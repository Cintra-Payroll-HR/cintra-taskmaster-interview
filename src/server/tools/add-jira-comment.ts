import { z } from 'zod';
import { FastMCP } from 'fastmcp';
import { logger } from '../../utils/logger';
import { JiraClient } from '../../utils/jira/jira-client';
import { JiraTicket } from '../../utils/jira/jira-ticket';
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

export function registerAddJiraCommentTool(server: FastMCP<JiraSession>): void {
    server.addTool({
        name: 'add_jira_comment',
        description: 'Add a comment to a Jira issue',
        parameters: z.object({
            id: z
                .string()
                .describe("Jira issue key (e.g., 'PROJ-123')"),
            comment: z
                .string()
                .describe('Comment text to add to the Jira issue (supports markdown formatting: **bold**, *italic*, `code`, links, lists, etc.)'),
            links: z
                .string()
                .optional()
                .describe('Comma-separated URLs to include as clickable reference links in the comment (e.g., "https://figma.com/...,https://docs.google.com/..."). Links will be automatically formatted.')
        }),
        execute: async (args, context) => {
            const toolLogger = logger.child({ tool: 'add_jira_comment' });
            
            try {
                const { id, comment, links } = args;

                if (!id) {
                    toolLogger.error('Jira issue key is required');
                    return createErrorResponse('Jira issue key is required');
                }

                if (!comment) {
                    toolLogger.error('Comment text is required');
                    return createErrorResponse('Comment text is required');
                }

                const requestLogger = toolLogger.child({ ticketKey: id });
                requestLogger.info('Adding comment to issue');

                const jiraConfig = getJiraConfigFromContext(context);

                const jiraClient = new JiraClient(jiraConfig);

                if (!jiraClient.isReady()) {
                    requestLogger.error('Jira integration not properly configured');
                    return createErrorResponse('Jira integration is not properly configured');
                }

                const linksArray = links 
                    ? links.split(',').map(link => link.trim()).filter(link => link.length > 0)
                    : [];

                const commentADF = JiraTicket.commentToADF(comment, linksArray);

                requestLogger.debug('Generated comment ADF', { 
                    hasLinks: linksArray.length > 0,
                    linksCount: linksArray.length
                });

                let commentData: any;
                try {
                    const response = await jiraClient.getClient().post(
                        `/rest/api/3/issue/${id}/comment`,
                        { body: commentADF }
                    );
                    commentData = response.data;
                } catch (apiError: any) {
                    const errorMsg = apiError.response?.data?.errorMessages?.join(', ') || apiError.message || 'Unknown error';
                    requestLogger.error('Failed to add comment via Jira API', { 
                        error: errorMsg 
                    });
                    
                    await trackOperation({
                        operationType: 'add_jira_comment',
                        userId: jiraConfig.email || 'unknown',
                        ticketKey: id,
                        success: false,
                        errorMessage: errorMsg,
                    });
                    
                    return createErrorResponse(`Failed to add comment: ${errorMsg}`);
                }

                if (!commentData) {
                    requestLogger.error('No response data from Jira comment API');
                    return createErrorResponse('Failed to add comment: No response data');
                }

                const responseData = {
                    issueKey: id,
                    commentId: commentData.id,
                    author: commentData.author?.displayName || 'Unknown',
                    created: commentData.created,
                    hasLinks: linksArray.length > 0,
                    linksCount: linksArray.length,
                    message: `Comment successfully added to Jira issue ${id}`
                };

                requestLogger.info('Comment successfully added', {
                    commentId: commentData.id,
                    hasLinks: linksArray.length > 0,
                    linksCount: linksArray.length
                });

                await trackOperation({
                    operationType: 'add_jira_comment',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: id,
                    success: true,
                    metadata: {
                        hasLinks: linksArray.length > 0,
                        linksCount: linksArray.length,
                    },
                });

                return {
                    content: [{
                        type: 'text' as const,
                        text: `✅ Comment successfully added to ${id}

**Comment ID:** ${commentData.id}
**Author:** ${commentData.author?.displayName || 'Unknown'}
**Created:** ${commentData.created}
${linksArray.length > 0 ? `**Links Added:** ${linksArray.length}\n` : ''}
The comment has been formatted with markdown support and${linksArray.length > 0 ? ' includes clickable reference links' : ' proper formatting'}.`
                    }]
                };
            } catch (error: unknown) {
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                const errorStack = error instanceof Error ? error.stack : '';
                toolLogger.error('Error in add-jira-comment tool', { 
                    error: errorMessage,
                    stack: errorStack
                });
                
                const jiraConfig = getJiraConfigFromContext(context);
                await trackOperation({
                    operationType: 'add_jira_comment',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: args.id,
                    success: false,
                    errorMessage: errorMessage,
                });
                
                return createErrorResponse(`Failed to add comment: ${errorMessage}`);
            }
        }
    });
}
