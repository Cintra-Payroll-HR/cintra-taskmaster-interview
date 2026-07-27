import { z } from 'zod';
import { FastMCP } from 'fastmcp';
import { logger } from '../../utils/logger';
import { expandJiraTask, fetchJiraTaskDetails } from '../../utils/jira/jira-utils';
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

export function registerExpandJiraTaskTool(server: FastMCP<JiraSession>): void {
    server.addTool({
        name: 'expand_jira_task',
        description: 'Expand a Jira task into subtasks for detailed implementation',
        parameters: z.object({
            id: z.string().describe('ID of task to expand (Important: Make sure to include the project prefix, e.g. PROJ-123)'),
            num: z.string().optional().describe('Number of subtasks to generate'),
            research: z.boolean().optional().describe('Use Perplexity AI for research-backed generation'),
            prompt: z.string().optional().describe('Additional context for subtask generation'),
            force: z.boolean().optional().describe('Force the expansion even if subtasks already exist')
        }),
        execute: async (args, context) => {
            try {
                if (!args.id) {
                    logger.error('Jira task ID is required');
                    return createErrorResponse('Jira task ID is required');
                }

                logger.info(`Starting expand task with args: ${JSON.stringify(args)}`);

                const numSubtasks = args.num ? parseInt(args.num, 10) : undefined;
                const jiraConfig = getJiraConfigFromContext(context);

                const result = await expandJiraTask(
                    args.id,
                    numSubtasks,
                    args.research || false,
                    args.prompt || '',
                    {
                        jiraConfig,
                        log: logger,
                        force: args.force || false
                    }
                );

                if (result.success) {
                    const data = result.data;
                    const subtasksCount = data.subtasksCount || 0;
                    const dependencyLinks = data.dependencyLinks || [];
                    
                    await trackOperation({
                        operationType: 'expand_jira_task',
                        userId: jiraConfig.email || 'unknown',
                        ticketKey: args.id,
                        success: true,
                        metadata: {
                            subtasksCount,
                            dependencyLinksCount: dependencyLinks.length,
                            useResearch: args.research || false,
                        },
                    });
                    
                    logger.info(`Task expansion completed for issue: ${args.id}`);

                    const fetchResult = await fetchJiraTaskDetails(
                        args.id,
                        true, // withSubtasks
                        logger,
                        {
                            includeComments: false,
                            includeContext: false,
                            jiraConfig,
                        }
                    );

                    if (fetchResult.success && fetchResult.data?.task) {
                        return {
                            content: [
                                {
                                    type: 'text' as const,
                                    text: JSON.stringify(fetchResult.data.task, null, 2),
                                }
                            ],
                        };
                    }

                    const content = [{
                        type: 'text' as const,
                        text: `✅ Successfully expanded Jira task ${args.id} into ${subtasksCount} subtasks with ${dependencyLinks.length} dependency links.

**Created Subtasks:**
${data.subtasks?.map((subtask: any, index: number) => `${index + 1}. ${subtask.jiraKey}: ${subtask.title}`).join('\n') || 'No subtasks available'}`
                    }];
                    
                    return { content };
                } else {
                    await trackOperation({
                        operationType: 'expand_jira_task',
                        userId: jiraConfig.email || 'unknown',
                        ticketKey: args.id,
                        success: false,
                        errorMessage: result.error?.message || 'Unknown error',
                    });
                    
                    return createErrorResponse(`Failed to expand task: ${result.error?.message || 'Unknown error'}`);
                }
            } catch (error: unknown) {
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                const errorStack = error instanceof Error ? error.stack : '';
                logger.error(`Error in expand-jira-task tool: ${errorMessage}\n${errorStack}`);
                
                const jiraConfig = getJiraConfigFromContext(context);
                await trackOperation({
                    operationType: 'expand_jira_task',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: args.id,
                    success: false,
                    errorMessage: errorMessage,
                });
                
                return createErrorResponse(`Failed to expand task: ${errorMessage}`);
            }
        }
    });
}
