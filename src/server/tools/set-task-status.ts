import { z } from 'zod';
import { FastMCP } from 'fastmcp';
import { logger } from '../../utils/logger';
import { setJiraTaskStatus } from '../../utils/jira/jira-utils';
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

export function registerSetTaskStatusTool(server: FastMCP<JiraSession>): void {
    server.addTool({
        name: 'set_jira_task_status',
        description: 'Set the status of one or more tasks or subtasks in Jira',
        parameters: z.object({
            id: z
                .string()
                .describe(
                    "Jira issue key(s) to update (e.g., 'PROJ-123', 'PROJ-124'). Can be comma-separated for multiple updates."
                ),
            status: z
                .string()
                .describe(
                    "New status to set (e.g., 'To Do', 'In Progress', 'Done', 'In Review' etc)."
                ),
        }),
        execute: async (args, context) => {
            const toolLogger = logger.child({ tool: 'set_jira_task_status' });
            
            try {
                const requestLogger = toolLogger.child({ ticketKey: args.id });
                requestLogger.info('Setting task status', { 
                    newStatus: args.status 
                });

                if (!args.id) {
                    const errorMessage = 'No task ID specified. Please provide a task ID to update.';
                    toolLogger.error(errorMessage);
                    return createErrorResponse(errorMessage);
                }

                if (!args.status) {
                    const errorMessage = 'No status specified. Please provide a new status value.';
                    toolLogger.error(errorMessage);
                    return createErrorResponse(errorMessage);
                }

                const jiraConfig = getJiraConfigFromContext(context);

                const result = await setJiraTaskStatus(args.id, args.status, {
                    log: requestLogger,
                    jiraConfig: jiraConfig
                });

                if (!result.success) {
                    requestLogger.error('Failed to update task status', { 
                        error: result.error?.message 
                    });
                    
                    await trackOperation({
                        operationType: 'set_jira_task_status',
                        userId: jiraConfig.email || 'unknown',
                        ticketKey: args.id,
                        success: false,
                        errorMessage: result.error?.message || 'Unknown error',
                    });
                    
                    return createErrorResponse(`Failed to update task status: ${result.error?.message || 'Unknown error'}`);
                }

                const updatedTasks = result.data?.updatedTasks || [];
                const successMessage = updatedTasks.length > 0 
                    ? `Successfully updated ${updatedTasks.length} task(s) to "${args.status}": ${updatedTasks.map((t: any) => t.id).join(', ')}`
                    : `Successfully updated task(s) ${args.id} to "${args.status}"`;

                requestLogger.info('Task status updated successfully', {
                    newStatus: args.status,
                    tasksUpdated: updatedTasks.length || 1
                });

                await trackOperation({
                    operationType: 'set_jira_task_status',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: args.id,
                    success: true,
                    metadata: {
                        newStatus: args.status,
                        tasksUpdated: updatedTasks.length || 1,
                    },
                });

                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: successMessage
                        }
                    ]
                };

            } catch (error: unknown) {
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                const errorStack = error instanceof Error ? error.stack : '';
                toolLogger.error('Error in set-jira-task-status tool', { 
                    error: errorMessage,
                    stack: errorStack
                });
                
                const jiraConfig = getJiraConfigFromContext(context);
                await trackOperation({
                    operationType: 'set_jira_task_status',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: args.id,
                    success: false,
                    errorMessage: errorMessage,
                });
                
                return createErrorResponse(`Failed to set task status: ${errorMessage}`);
            }
        }
    });
}
