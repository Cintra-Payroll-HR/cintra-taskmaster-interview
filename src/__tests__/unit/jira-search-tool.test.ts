/**
 * Unit tests for the searchJiraIssuesUsingJql MCP tool
 */

const mockSearchIssues = jest.fn();
const mockIsReady = jest.fn(() => true);

jest.mock('../../utils/jira/jira-client', () => ({
    JiraClient: jest.fn().mockImplementation(() => ({
        isReady: mockIsReady,
        searchIssues: mockSearchIssues,
    })),
}));

jest.mock('../../utils/logger', () => ({
    logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        child: jest.fn(() => ({
            debug: jest.fn(),
            info: jest.fn(),
            warn: jest.fn(),
            error: jest.fn(),
        })),
    },
}));

jest.mock('../../utils/utils', () => ({
    createErrorResponse: (msg: string) => ({
        content: [{ type: 'text', text: `Error: ${msg}` }],
        isError: true,
    }),
}));

jest.mock('../../utils/fastmcp-config', () => ({
    getJiraConfigFromContext: jest.fn(() => ({
        baseUrl: 'https://api.atlassian.com/ex/jira/test-cloud-id',
        email: 'test@example.com',
        apiToken: 'test-token',
        project: 'JAR',
        isOAuth: true,
    })),
}));

const mockAddTool = jest.fn();
jest.mock('fastmcp', () => ({
    FastMCP: jest.fn().mockImplementation(() => ({
        addTool: mockAddTool,
    })),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { FastMCP } = require('fastmcp');

import { registerSearchJiraIssuesUsingJqlTool } from '../../server/tools/search-jira-issues-using-jql';

describe('searchJiraIssuesUsingJql', () => {
    let server: any;
    let executeTool: (args: Record<string, unknown>, context: unknown) => Promise<any>;

    const mockContext = {
        session: {
            JIRA_API_URL: 'https://api.atlassian.com/ex/jira/test-cloud-id',
            JIRA_EMAIL: 'test@example.com',
            JIRA_API_TOKEN: 'test-token',
            JIRA_PROJECT: 'JAR',
        },
    };

    beforeEach(() => {
        jest.clearAllMocks();
        mockAddTool.mockClear();
        mockIsReady.mockReturnValue(true);
        server = new FastMCP();
        registerSearchJiraIssuesUsingJqlTool(server);
        const toolDef = mockAddTool.mock.calls[mockAddTool.mock.calls.length - 1][0];
        executeTool = toolDef.execute;
    });

    it('should register with the correct name and read-only annotations', () => {
        const toolDef = mockAddTool.mock.calls[0][0];
        expect(toolDef.name).toBe('searchJiraIssuesUsingJql');
        expect(toolDef.annotations.readOnlyHint).toBe(true);
    });

    it('should return search results from JQL query', async () => {
        mockSearchIssues.mockResolvedValueOnce({
            success: true,
            data: [
                {
                    jiraKey: 'JAR-100',
                    title: 'Implement search feature',
                    status: 'In Progress',
                    issueType: 'Story',
                    priority: 'High',
                    assignee: 'user-123',
                    created: '2026-03-01T00:00:00Z',
                    updated: '2026-03-10T00:00:00Z',
                },
                {
                    jiraKey: 'JAR-101',
                    title: 'Fix login bug',
                    status: 'To Do',
                    issueType: 'Bug',
                    priority: 'Highest',
                    assignee: '',
                    created: '2026-03-05T00:00:00Z',
                    updated: '2026-03-08T00:00:00Z',
                },
            ],
        });

        const result = await executeTool(
            { jql: 'project = JAR ORDER BY created DESC', maxResults: 25 },
            mockContext
        );

        expect(result.isError).toBeUndefined();
        const parsed = JSON.parse(result.content[0].text);
        expect(parsed.total).toBe(2);
        expect(parsed.issues[0].key).toBe('JAR-100');
        expect(parsed.issues[0].summary).toBe('Implement search feature');
        expect(parsed.issues[0].status).toBe('In Progress');
        expect(parsed.issues[1].key).toBe('JAR-101');
        expect(parsed.issues[1].issueType).toBe('Bug');
    });

    it('should pass custom fields to the Jira client', async () => {
        mockSearchIssues.mockResolvedValueOnce({ success: true, data: [] });

        await executeTool(
            { jql: 'project = JAR', fields: 'summary,status', maxResults: 10 },
            mockContext
        );

        expect(mockSearchIssues).toHaveBeenCalledWith(
            'project = JAR',
            expect.objectContaining({
                fields: 'summary,status',
                maxResults: 10,
            })
        );
    });

    it('should use default fields when none are specified', async () => {
        mockSearchIssues.mockResolvedValueOnce({ success: true, data: [] });

        await executeTool({ jql: 'project = JAR', maxResults: 25 }, mockContext);

        expect(mockSearchIssues).toHaveBeenCalledWith(
            'project = JAR',
            expect.objectContaining({
                fields: 'summary,status,issuetype,priority,assignee,created,updated',
            })
        );
    });

    it('should return error when Jira is not configured', async () => {
        mockIsReady.mockReturnValueOnce(false);

        const result = await executeTool({ jql: 'project = JAR', maxResults: 25 }, mockContext);

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('Jira is not configured');
    });

    it('should return error when JQL search fails', async () => {
        mockSearchIssues.mockResolvedValueOnce({
            success: false,
            error: { message: 'Invalid JQL: unknown field "foo"' },
        });

        const result = await executeTool({ jql: 'foo = bar', maxResults: 25 }, mockContext);

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('Invalid JQL');
    });

    it('should return error when search throws an exception', async () => {
        mockSearchIssues.mockRejectedValueOnce(new Error('Network timeout'));

        const result = await executeTool({ jql: 'project = JAR', maxResults: 25 }, mockContext);

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('Network timeout');
    });

    it('should omit empty assignee from results', async () => {
        mockSearchIssues.mockResolvedValueOnce({
            success: true,
            data: [
                {
                    jiraKey: 'JAR-200',
                    title: 'Unassigned task',
                    status: 'To Do',
                    issueType: 'Task',
                    priority: 'Medium',
                    assignee: '',
                    created: '2026-03-10T00:00:00Z',
                    updated: '2026-03-10T00:00:00Z',
                },
            ],
        });

        const result = await executeTool({ jql: 'project = JAR', maxResults: 25 }, mockContext);

        const parsed = JSON.parse(result.content[0].text);
        expect(parsed.issues[0].assignee).toBeUndefined();
    });
});
