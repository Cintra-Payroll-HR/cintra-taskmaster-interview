import { z } from 'zod';
import { FastMCP } from 'fastmcp';
import { logger } from '../../utils/logger';
import { createErrorResponse } from '../../utils/utils';
import { getJiraConfigFromContext } from '../../utils/fastmcp-config';
import { JiraClient } from '../../utils/jira/jira-client';

interface JiraSession {
    JIRA_API_URL: string;
    JIRA_EMAIL: string;
    JIRA_API_TOKEN: string;
    JIRA_PROJECT: string;
    [key: string]: unknown;
}

export function registerSearchJiraIssuesUsingJqlTool(server: FastMCP<JiraSession>): void {
    server.addTool({
        name: 'searchJiraIssuesUsingJql',
        description:
            'Search Jira issues using JQL (Jira Query Language). ' +
            'Returns issue keys, summaries, statuses, and types. Use the returned key with get_jira_task to view full details. ' +
            'Example JQL: project = JAR AND status = "In Progress" ORDER BY priority DESC',
        annotations: {
            title: 'Search Jira Issues (JQL)',
            readOnlyHint: true,
            openWorldHint: true,
        },
        parameters: z.object({
            jql: z
                .string()
                .describe(
                    'JQL query string (e.g., \'project = JAR AND status = "To Do"\', \'assignee = currentUser() ORDER BY updated DESC\')'
                ),
            maxResults: z
                .number()
                .min(1)
                .max(100)
                .optional()
                .default(25)
                .describe('Maximum number of results to return (default: 25, max: 100)'),
            fields: z
                .string()
                .optional()
                .describe(
                    'Comma-separated list of Jira fields to return (default: summary,status,issuetype,priority,assignee,created,updated)'
                ),
        }),
        execute: async (args, context) => {
            const toolLogger = logger.child({ tool: 'searchJiraIssuesUsingJql' });

            try {
                const jiraConfig = getJiraConfigFromContext(context);

                const jiraClient = new JiraClient(jiraConfig);

                if (!jiraClient.isReady()) {
                    return createErrorResponse(
                        'Jira is not configured. Please provide Jira credentials via OAuth or environment variables.'
                    );
                }

                const defaultFields = 'summary,status,issuetype,priority,assignee,created,updated';

                toolLogger.info('Executing JQL search', { jql: args.jql, maxResults: args.maxResults });

                const result = await jiraClient.searchIssues(args.jql, {
                    maxResults: args.maxResults,
                    fields: args.fields || defaultFields,
                    log: toolLogger,
                });

                if (!result.success) {
                    const errorMsg = result.error?.message || 'Search failed';
                    toolLogger.error('JQL search failed', { error: errorMsg });
                    return createErrorResponse(`Jira JQL search failed: ${errorMsg}`);
                }

                const tickets = result.data || [];

                const issues = tickets.map((ticket) => ({
                    key: ticket.jiraKey,
                    summary: ticket.title,
                    status: ticket.status,
                    issueType: ticket.issueType,
                    priority: ticket.priority,
                    assignee: ticket.assignee || undefined,
                    created: ticket.created || undefined,
                    updated: ticket.updated || undefined,
                }));

                const output = {
                    total: issues.length,
                    issues,
                };

                toolLogger.info('JQL search completed', { returned: issues.length });

                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: JSON.stringify(output, null, 2),
                        },
                    ],
                };
            } catch (error: unknown) {
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                toolLogger.error(`Error in searchJiraIssuesUsingJql: ${errorMessage}`);
                return createErrorResponse(`Jira JQL search failed: ${errorMessage}`);
            }
        },
    });
}
