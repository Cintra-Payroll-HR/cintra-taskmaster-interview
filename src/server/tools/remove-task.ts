import { z } from 'zod';
import { FastMCP } from 'fastmcp';
import { logger } from '../../utils/logger';
import { removeJiraTask } from '../../utils/jira/jira-utils';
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

export function registerRemoveTaskTool(server: FastMCP<JiraSession>): void {
    server.addTool({
        name: 'remove_jira_task',
        description: 'Remove a Jira issue (task or subtask) from the Jira project',
        parameters: z.object({
            id: z
                .string()
                .describe(
                    "Jira issue key(s) to remove (e.g., 'PROJ-123' or 'PROJ-123,PROJ-124')"
                ),
        }),
        execute: async (args, context) => {
            try {
                const { id } = args;

                if (!id) {
                    logger.error('Jira issue key is required');
                    return createErrorResponse('Jira issue key is required');
                }

                const taskIdArray = id.split(',').map((taskId) => taskId.trim());

                logger.info(
                    `Removing ${taskIdArray.length} Jira issue(s) with key(s): ${taskIdArray.join(', ')}`
                );

                const jiraConfig = getJiraConfigFromContext(context);

                const results = [];

                for (const taskId of taskIdArray) {
                    try {
                        const result = await removeJiraTask(taskId, logger, { jiraConfig });
                        if (result.success) {
                            results.push({
                                taskId,
                                success: true,
                                message: result.data.message,
                                removedTask: result.data.removedTask
                            });
                            logger.info(`Successfully removed Jira issue: ${taskId}`);
                            
                            await trackOperation({
                                operationType: 'remove_jira_task',
                                userId: jiraConfig.email || 'unknown',
                                ticketKey: taskId,
                                success: true,
                            });
                        } else {
                            results.push({
                                taskId,
                                success: false,
                                error: result.error?.message || 'Unknown error'
                            });
                            logger.error(
                                `Error removing Jira issue ${taskId}: ${result.error?.message || 'Unknown error'}`
                            );
                            
                            await trackOperation({
                                operationType: 'remove_jira_task',
                                userId: jiraConfig.email || 'unknown',
                                ticketKey: taskId,
                                success: false,
                                errorMessage: result.error?.message || 'Unknown error',
                            });
                        }
                    } catch (error) {
                        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                        results.push({
                            taskId,
                            success: false,
                            error: errorMessage
                        });
                        logger.error(`Error removing Jira issue ${taskId}: ${errorMessage}`);
                        
                        await trackOperation({
                            operationType: 'remove_jira_task',
                            userId: jiraConfig.email || 'unknown',
                            ticketKey: taskId,
                            success: false,
                            errorMessage: errorMessage,
                        });
                    }
                }

                const successfulRemovals = results.filter((r) => r.success);
                const failedRemovals = results.filter((r) => !r.success);

                if (successfulRemovals.length === 0) {
                    return createErrorResponse(
                        `Failed to remove any Jira issues. Details: ${failedRemovals
                            .map((r) => `${r.taskId}: ${r.error}`)
                            .join('; ')}`
                    );
                }

                const responseData = {
                    totalIssues: taskIdArray.length,
                    successful: successfulRemovals.length,
                    failed: failedRemovals.length,
                    results: results
                };

                logger.info(`Task removal completed. Successfully removed ${successfulRemovals.length} out of ${taskIdArray.length} issues`);

                return {
                    content: [{
                        type: 'text' as const,
                        text: JSON.stringify(responseData, null, 2)
                    }]
                };
            } catch (error: unknown) {
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                const errorStack = error instanceof Error ? error.stack : '';
                logger.error(`Error in remove-jira-task tool: ${errorMessage}\n${errorStack}`);
                
                const jiraConfig = getJiraConfigFromContext(context);
                await trackOperation({
                    operationType: 'remove_jira_task',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: args.id,
                    success: false,
                    errorMessage: errorMessage,
                });
                
                return createErrorResponse(`Failed to remove task: ${errorMessage}`);
            }
        }
    });
}
