import { z } from 'zod';
import { FastMCP } from 'fastmcp';
import { logger } from '../../utils/logger';
import { fetchJiraTaskDetails } from '../../utils/jira/jira-utils';
import { createErrorResponse } from '../../utils/utils';
import { getJiraConfigFromContext } from '../../utils/fastmcp-config';
import { trackOperation } from '../../utils/metrics';

interface JiraSession {
    JIRA_API_URL: string;
    JIRA_EMAIL: string;
    JIRA_API_TOKEN: string;
    JIRA_PROJECT: string;
    [key: string]: unknown;
}

export function registerGetTaskTool(server: FastMCP<JiraSession>): void {
    server.addTool({
        name: 'get_jira_task',
        description: 'Get detailed information about a specific Jira task.',
        annotations: {
            title: 'Get Jira Task',
            readOnlyHint: true,
            openWorldHint: true,
        },
        parameters: z.object({
            issueKey: z
                .string()
                .describe(
                    'Jira issue key to fetch (e.g. PROJ-123). Must include the project prefix.'
                ),
            withSubtasks: z
                .boolean()
                .optional()
                .default(false)
                .describe('If true, will fetch subtasks for the parent task'),
            includeComments: z
                .boolean()
                .optional()
                .default(false)
                .describe(
                    'If true, will fetch and include comments'
                ),
            includeContext: z
                .boolean()
                .optional()
                .default(false)
                .describe('If true, will include related tickets and PR context'),
            maxRelatedTickets: z
                .number()
                .min(1)
                .max(10)
                .optional()
                .default(5)
                .describe('Maximum number of related tickets to fetch in context (default: 5, max: 10)')
        }),
        execute: async (args, context) => {
            const toolLogger = logger.child({ tool: 'get_jira_task' });
            
            try {
                const {
                    issueKey: taskId,
                    includeComments = false,
                    includeContext = false,
                    withSubtasks = false,
                    maxRelatedTickets = 5
                } = args;

                if (!taskId) {
                    toolLogger.error('Task ID is required');
                    return createErrorResponse('Task ID is required');
                }

                const requestLogger = toolLogger.child({ ticketKey: taskId });
                
                requestLogger.info('Retrieving task details', {
                    includeComments,
                    includeContext,
                    withSubtasks,
                    maxRelatedTickets
                });

                const jiraConfig = getJiraConfigFromContext(context);

                const result = await fetchJiraTaskDetails(
                    taskId,
                    withSubtasks,
                    requestLogger,
                    { 
                        includeComments, 
                        includeContext, 
                        maxRelatedTickets, 
                        jiraConfig
                    }
                );

                if (!result.success) {
                    await trackOperation({
                        operationType: 'get_jira_task',
                        userId: jiraConfig.email || 'unknown',
                        ticketKey: taskId,
                        success: false,
                        errorMessage: result.error?.message || 'Unknown error',
                    });
                    requestLogger.error('Failed to fetch task', { 
                        error: result.error?.message 
                    });
                    return createErrorResponse(`Failed to fetch task: ${result.error?.message || 'Unknown error'}`);
                }

                const task = result.data?.task;

                const formattedTaskData = typeof task === 'object' && task
                    ? JSON.stringify(task, null, 2)
                    : String(task);

                const content = [{
                    type: 'text' as const,
                    text: formattedTaskData
                }];

                await trackOperation({
                    operationType: 'get_jira_task',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: taskId,
                    success: true,
                    metadata: {
                        withSubtasks,
                        includeComments,
                        includeContext,
                    },
                });

                logger.info(`Task details retrieval completed for issue: ${taskId}`);
                requestLogger.info('Task details retrieved successfully', {
                    hasSubtasks: withSubtasks
                });

                return { content };
            } catch (error: unknown) {
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                const errorStack = error instanceof Error ? error.stack : '';
                logger.error('Error in get-jira-task tool', { 
                    error: errorMessage,
                    stack: errorStack
                });

                const jiraConfig = getJiraConfigFromContext(context);
                await trackOperation({
                    operationType: 'get_jira_task',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: args.issueKey,
                    success: false,
                    errorMessage: errorMessage,
                });

                return createErrorResponse(`Failed to get task: ${errorMessage}`);
            }
        }
    });
}
