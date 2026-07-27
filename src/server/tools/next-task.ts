import { z } from 'zod';
import { FastMCP } from 'fastmcp';
import { logger } from '../../utils/logger';
import { findNextJiraTask } from '../../utils/jira/jira-utils';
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

export function registerNextTaskTool(server: FastMCP<JiraSession>): void {
    server.addTool({
        name: 'next_jira_task',
        description: 'Find the next Jira task to work on based on dependencies and status',
        parameters: z.object({
            parentKey: z
                .string()
                .describe(
                    'Parent Jira issue key (epic or task with subtasks) to filter tasks by, if no parent key is provided, pass in "all" as the parameter'
                ),
            projectKey: z
                .string()
                .describe(
                    'The project key to filter tasks by (e.g., "JAR", "PROJ"). Required so it knows which project to look in'
                ),
            assigneeEmail: z
                .string()
                .optional()
                .describe(
                    'Optional assignee email to filter tasks assigned to a specific user. If not provided, returns tasks assigned to anyone'
                ),
            assignedToMe: z
                .boolean()
                .optional()
                .describe(
                    'If true, automatically filters tasks assigned to the current authenticated user. Works for both OAuth and header-based authentication. Takes precedence over assigneeEmail if both are provided.'
                ),
        }),
        execute: async (args, context) => {
            try {
                const parentKey = args.parentKey === 'all' ? '' : args.parentKey;

                const jiraConfig = getJiraConfigFromContext(context);

                let finalAssigneeEmail = args.assigneeEmail;

                if (args.assignedToMe) {
                    const currentUserEmail = jiraConfig.email;
                    
                    if (currentUserEmail) {
                        finalAssigneeEmail = currentUserEmail;
                        logger.info(`🎯 Using assignedToMe=true with current user: ${currentUserEmail}`);
                    } else {
                        logger.warn('⚠️  assignedToMe=true but no email found in config, will search all tasks');
                    }
                }

                logger.info(`Finding next task with args: ${JSON.stringify({
                    ...args,
                    resolvedAssigneeEmail: finalAssigneeEmail
                })}`);

                const result = await findNextJiraTask(
                    parentKey,
                    logger,
                    {
                        jiraConfig,
                        projectKey: args.projectKey,
                        assigneeEmail: finalAssigneeEmail
                    }
                );

                if (!result.success) {
                    logger.error(`Failed to find next task: ${result.error?.message || 'Unknown error'}`);
                    
                    await trackOperation({
                        operationType: 'next_jira_task',
                        userId: jiraConfig.email || 'unknown',
                        projectKey: args.projectKey,
                        success: false,
                        errorMessage: result.error?.message || 'Unknown error',
                        metadata: {
                            parentKey: parentKey || 'all',
                            assigneeEmail: finalAssigneeEmail,
                        },
                    });
                    
                    return createErrorResponse(`Failed to find next task: ${result.error?.message || 'Unknown error'}`);
                }

                if (!result.data?.nextTask) {
                    const assigneeInfo = finalAssigneeEmail ? ` assigned to ${finalAssigneeEmail}` : '';
                    const message = `No eligible next task found${assigneeInfo}. All tasks are either completed or have unsatisfied dependencies`;
                    logger.info(message);
                    
                    await trackOperation({
                        operationType: 'next_jira_task',
                        userId: jiraConfig.email || 'unknown',
                        projectKey: args.projectKey,
                        success: true,
                        metadata: {
                            parentKey: parentKey || 'all',
                            assigneeEmail: finalAssigneeEmail,
                            taskFound: false,
                        },
                    });
                    
                    return {
                        content: [
                            {
                                type: 'text' as const,
                                text: message
                            }
                        ]
                    };
                }

                const nextTask = result.data.nextTask;
                logger.info(`Successfully found next task: ${nextTask.id || 'No available tasks'}`);
                
                await trackOperation({
                    operationType: 'next_jira_task',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: nextTask.id,
                    projectKey: args.projectKey,
                    success: true,
                    metadata: {
                        parentKey: parentKey || 'all',
                        assigneeEmail: finalAssigneeEmail,
                        taskFound: true,
                    },
                });
                
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: typeof nextTask === 'object'
                                ? JSON.stringify(nextTask, null, 2)
                                : String(nextTask)
                        }
                    ]
                };

            } catch (error: unknown) {
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                const errorStack = error instanceof Error ? error.stack : '';
                logger.error(`Error in next-jira-task tool: ${errorMessage}\n${errorStack}`);

                const jiraConfig = getJiraConfigFromContext(context);
                await trackOperation({
                    operationType: 'next_jira_task',
                    userId: jiraConfig.email || 'unknown',
                    projectKey: args.projectKey,
                    success: false,
                    errorMessage: errorMessage,
                    metadata: {
                        parentKey: args.parentKey === 'all' ? 'all' : args.parentKey,
                    },
                });

                return createErrorResponse(`Failed to find next task: ${errorMessage}`);
            }
        }
    });
}
