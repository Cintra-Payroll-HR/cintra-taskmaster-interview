import { z } from 'zod';
import { FastMCP } from 'fastmcp';
import { logger } from '../../utils/logger';
import { JiraClient } from '../../utils/jira/jira-client';
import { JiraTicket } from '../../utils/jira/jira-ticket';
import { createErrorResponse } from '../../utils/utils';
import { getJiraConfigFromContext } from '../../utils/fastmcp-config';
import { generateText } from '../../utils/ai/ai-services';
import { fetchJiraTaskDetails } from '../../utils/jira/jira-utils';
import { trackOperation } from '../../utils/metrics';

interface JiraSession {
    JIRA_API_URL: string;
    JIRA_EMAIL: string;
    JIRA_API_TOKEN: string;
    JIRA_PROJECT: string;
    [key: string]: unknown;
}


/**
 * Generate system prompt for test strategy generation
 */
function getTestStrategySystemPrompt(): string {
    return `You are an expert QA engineer and test strategist. Generate concise, focused test strategies that describe HOW to test the functionality.

CRITICAL RULES:
- Generate the SAME NUMBER of test scenarios as there are acceptance criteria scenarios in the ticket
- DO NOT use BDD format (Given/When/Then) - that's for acceptance criteria only
- KEEP IT BRIEF: Maximum 3-4 action items per test scenario
- Focus ONLY on the most critical test steps

TEST STRATEGY FORMAT:
Each test scenario should have 3-4 high-level test steps covering:
1. Test setup/preparation
2. Core test execution
3. Validation/verification
4. (Optional) Edge case or error handling

FORMATTING:
- Use "**Test Scenario X: [Description]**" for headers
- List 3-4 concise action items per scenario (will be converted to checkboxes)
- Each action item should be one clear test step
- Combine related activities into single action items

Example format:
**Test Scenario 1: API Endpoint Validation**
- Set up test environment with sample data and configure API client
- Execute API calls with valid and invalid payloads
- Verify response codes, data structure, and error handling
- Test edge cases including empty requests and malformed data

CRITICAL: Keep each scenario to 3-4 action items maximum. Be concise and focus on high-level test activities.

Generate ONLY the test scenarios without preamble or explanations.`;
}

export function registerAddTestStrategyTool(server: FastMCP<JiraSession>): void {
    server.addTool({
        name: 'add_test_strategy',
        description: `Generate and add a test plan / test strategy to a Jira ticket. This is the ONLY tool for adding test plans or test strategies — do NOT use update_jira_task for this purpose.

Use this tool whenever the user asks to: add a test plan, create a test strategy, populate the test plan field, generate test scenarios, or add QA coverage to a ticket.

This tool fetches the full ticket details, uses Claude to generate focused test scenarios based on the ticket content and acceptance criteria, then adds the test strategy as a structured comment on the ticket.

The generated test strategy includes:
- Focused test scenarios matching the number of acceptance criteria
- Concise, actionable test steps (3-4 per scenario)
- Scenarios aligned with acceptance criteria`,
        parameters: z.object({
            id: z
                .string()
                .describe("Jira issue key (e.g., 'PROJ-123')"),
            description: z
                .string()
                .describe('Additional context or specific requirements for the test strategy (e.g., "Focus on authentication flows", "Include performance testing considerations")')
        }),
        execute: async (args, context) => {
            try {
                const { id, description } = args;

                if (!id) {
                    logger.error('Jira issue key is required');
                    return createErrorResponse('Jira issue key is required');
                }

                if (!description) {
                    logger.error('Description/context for test strategy is required');
                    return createErrorResponse('Description/context for test strategy is required');
                }

                logger.info(`Generating test strategy for Jira issue ${id}`);

                const jiraConfig = getJiraConfigFromContext(context);

                const jiraClient = new JiraClient(jiraConfig);

                if (!jiraClient.isReady()) {
                    logger.error('Jira integration is not properly configured');
                    return createErrorResponse('Jira integration is not properly configured');
                }

                logger.info(`Fetching full details for ${id}`);
                const fetchResult = await fetchJiraTaskDetails(
                    id,
                    false, // withSubtasks
                    logger,
                    {
                        includeComments: false,
                        includeContext: false,
                        jiraConfig
                    }
                );

                if (!fetchResult.success) {
                    logger.error(`Failed to fetch task: ${fetchResult.error?.message || 'Unknown error'}`);
                    
                    await trackOperation({
                        operationType: 'add_test_strategy',
                        userId: jiraConfig.email || 'unknown',
                        ticketKey: id,
                        success: false,
                        errorMessage: fetchResult.error?.message || 'Failed to fetch task',
                    });
                    
                    return createErrorResponse(`Failed to fetch task: ${fetchResult.error?.message || 'Unknown error'}`);
                }

                const task = fetchResult.data?.task;
                if (!task) {
                    logger.error('No task data found');
                    return createErrorResponse('No task data found');
                }

                const acceptanceCriteriaCount = (task.acceptanceCriteria?.match(/\*\*Scenario \d+:/g) || []).length || 2;

                const ticketContext = `
**Ticket Information:**
- **Key:** ${task.jiraKey || id}
- **Title:** ${task.title}
- **Type:** ${task.issueType}
- **Priority:** ${task.priority || 'Not set'}
${task.parentKey ? `- **Parent/Epic:** ${task.parentKey}` : ''}

**Description:**
${task.description || 'No description provided'}

${task.acceptanceCriteria ? `**Acceptance Criteria:**
${task.acceptanceCriteria}

(Note: Generate ${acceptanceCriteriaCount} test scenarios to match the ${acceptanceCriteriaCount} acceptance criteria scenarios)` : ''}

${task.details ? `**Implementation Details:**
${task.details}` : ''}

${task.testStrategy ? `**Existing Test Strategy:**
${task.testStrategy}` : ''}

**Additional Context:**
${description}
`.trim();

                logger.info(`Generating test strategy using Claude for ${task.issueType} ticket`);

                const systemPrompt = getTestStrategySystemPrompt();
                const userPrompt = `Generate ${acceptanceCriteriaCount} focused test scenarios for the following Jira ticket:

${ticketContext}

IMPORTANT: Each test scenario should have ONLY 3-4 high-level action items. Keep it concise and focus on the most critical test steps. Do NOT use Given/When/Then format - use clear test steps as action items instead.`;

                let testStrategy: string;
                try {
                    testStrategy = (await generateText(userPrompt, systemPrompt, {
                        temperature: 0.3,
                        maxTokens: 1000
                    })).text;
                } catch (aiError) {
                    const aiErrorMessage = aiError instanceof Error ? aiError.message : 'Unknown error';
                    logger.error(`Failed to generate test strategy: ${aiErrorMessage}`);
                    
                    await trackOperation({
                        operationType: 'add_test_strategy',
                        userId: jiraConfig.email || 'unknown',
                        ticketKey: id,
                        success: false,
                        errorMessage: `AI generation failed: ${aiErrorMessage}`,
                    });
                    
                    return createErrorResponse(`Failed to generate test strategy: ${aiErrorMessage}`);
                }

                if (!testStrategy || testStrategy.trim().length === 0) {
                    logger.error('Generated test strategy is empty');
                    return createErrorResponse('Generated test strategy is empty');
                }

                logger.info(`Successfully generated test strategy (${testStrategy.length} characters)`);

                const commentMarkdown = `**Test Strategy**

${testStrategy.trim()}`;

                const commentADF = JiraTicket.testStrategyToADF(commentMarkdown);

                logger.info(`Generated ADF: ${JSON.stringify(commentADF, null, 2)}`);

                logger.info(`Adding test strategy comment to ${id}`);
                const client = new JiraClient(jiraConfig);
                
                let commentData: any;
                try {
                    const response = await client.getClient().post(
                        `/rest/api/3/issue/${id}/comment`,
                        { body: commentADF }
                    );
                    commentData = response.data;
                } catch (apiError: any) {
                    const errorMsg = apiError.response?.data?.errorMessages?.join(', ') || apiError.message || 'Unknown error';
                    logger.error(`Failed to add comment via Jira API: ${errorMsg}`);
                    
                    await trackOperation({
                        operationType: 'add_test_strategy',
                        userId: jiraConfig.email || 'unknown',
                        ticketKey: id,
                        success: false,
                        errorMessage: `Failed to add comment: ${errorMsg}`,
                    });
                    
                    return createErrorResponse(`Failed to add test strategy comment: ${errorMsg}`);
                }
                
                if (!commentData) {
                    logger.error('No response data from Jira comment API');
                    return createErrorResponse('Failed to add comment: No response data');
                }

                const responseData = {
                    issueKey: id,
                    issueTitle: task.title,
                    issueType: task.issueType,
                    commentId: commentData.id,
                    testStrategyLength: testStrategy.length,
                    author: commentData.author?.displayName || 'Unknown',
                    created: commentData.created,
                    message: `Test strategy successfully generated and added to ${id}`
                };

                logger.info(`Test strategy successfully added to Jira issue ${id}`);

                await trackOperation({
                    operationType: 'add_test_strategy',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: id,
                    success: true,
                    metadata: {
                        issueType: task.issueType,
                        scenariosCount: acceptanceCriteriaCount,
                        strategyLength: testStrategy.length,
                    },
                });

                return {
                    content: [{
                        type: 'text' as const,
                        text: `✅ Test strategy successfully generated and added to ${id}

**Ticket:** ${task.title}
**Type:** ${task.issueType}
**Comment ID:** ${commentData.id}

The test strategy includes ${acceptanceCriteriaCount} focused test scenarios with actionable test steps.`
                    }]
                };
            } catch (error: unknown) {
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                const errorStack = error instanceof Error ? error.stack : '';
                logger.error(`Error in add-test-strategy tool: ${errorMessage}\n${errorStack}`);
                
                const jiraConfig = getJiraConfigFromContext(context);
                await trackOperation({
                    operationType: 'add_test_strategy',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: args.id,
                    success: false,
                    errorMessage: errorMessage,
                });
                
                return createErrorResponse(`Failed to generate and add test strategy: ${errorMessage}`);
            }
        }
    });
}

