import { z } from 'zod';
import { FastMCP } from 'fastmcp';
import { logger } from '../../utils/logger';
import { fetchJiraTaskDetails, addIssueDependencies } from '../../utils/jira/jira-utils';
import { JiraClient } from '../../utils/jira/jira-client';
import { JiraTicket } from '../../utils/jira/jira-ticket';
import { createErrorResponse } from '../../utils/utils';
import { generateTicketFields } from '../../utils/ai/ai-ticket-generator';
import { TICKET_FRAMEWORKS } from '../../utils/jira/ticket-frameworks';
import { getJiraConfigFromContext } from '../../utils/fastmcp-config';
import { trackOperation } from '../../utils/metrics';

interface JiraSession {
    JIRA_API_URL: string;
    JIRA_EMAIL: string;
    JIRA_API_TOKEN: string;
    JIRA_PROJECT: string;
    [key: string]: unknown;
}

export function registerUpdateTaskTool(server: FastMCP<JiraSession>): void {
    server.addTool({
        name: 'update_jira_task',
        description: `Updates a Jira task by ID using AI-generated ticket-type-specific frameworks. WARNING: This tool regenerates ALL ticket content (description, acceptance criteria) via AI. Do NOT use this to add a test plan or test strategy — use the add_test_strategy tool instead.

The tool takes a natural language prompt describing desired changes and uses Claude to intelligently regenerate the ticket content following proper frameworks:

**Supported Ticket Types:**
- **Task**: User stories with BDD acceptance criteria
- **Story**: User-focused features with clear acceptance criteria  
- **Bug**: Issue reports with reproduction steps and fix validation
- **Spike**: Research tickets with investigation scope and deliverables
- **Epic**: High-level initiatives with strategic goals
- **Subtask**: Focused work items linked to parent tickets

The AI will automatically structure the content using proper user story format in descriptions and BDD scenarios in acceptance criteria.`,
        parameters: z.object({
            id: z
                .string()
                .describe('Jira issue key of the task to update (e.g., \'PROJ-123\')'),
            prompt: z
                .string()
                .describe('A prompt given to an LLM describing the changes to make to Jira tasks (Be very detailed about which fields of the task need to be updated and what changes should be made)'),
            dependsOn: z
                .string()
                .optional()
                .describe('Jira issue key to add as a dependency (e.g., "PROJ-123"). The current ticket will depend on this ticket.'),
            blocks: z
                .string()
                .optional()
                .describe('Jira issue key to add as blocked by this ticket (e.g., "PROJ-456"). This ticket will block the specified ticket.'),
            links: z
                .string()
                .optional()
                .describe('Comma-separated URLs to add/replace as clickable reference links in the ticket (e.g., "https://figma.com/...,https://docs.google.com/..."). Links will be automatically formatted in a References section.'),
        }),
        execute: async (args, context) => {
            try {
                if (!args.id) {
                    logger.error('Task ID is required');
                    return createErrorResponse('Task ID is required');
                }

                if (!args.prompt && !args.dependsOn && !args.blocks && !args.links) {
                    logger.error('Either prompt with field changes, dependency parameters (dependsOn/blocks), or links is required');
                    return createErrorResponse('Either prompt with field changes, dependency parameters (dependsOn/blocks), or links is required');
                }

                logger.info(`Updating Jira task ${args.id}${args.prompt ? ' with AI-generated framework content' : ''}${args.dependsOn || args.blocks ? ' with dependency links' : ''}`);

                const jiraConfig = getJiraConfigFromContext(context);
                const jiraClient = new JiraClient(jiraConfig);

                if (!jiraClient.isReady()) {
                    logger.error('Jira integration is not properly configured');
                    return createErrorResponse('Jira integration is not properly configured');
                }

                let currentTicket: JiraTicket | null = null;
                let generatedFields: any = {};

                if (args.prompt || args.links) {
                    logger.info(`Fetching current details for ${args.id}`);
                    const fetchResult = await fetchJiraTaskDetails(
                        args.id,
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
                            operationType: 'update_jira_task',
                            userId: jiraConfig.email || 'unknown',
                            ticketKey: args.id,
                            success: false,
                            errorMessage: fetchResult.error?.message || 'Failed to fetch task',
                        });
                        
                        return createErrorResponse(`Failed to fetch task: ${fetchResult.error?.message || 'Unknown error'}`);
                    }

                    const currentTask = fetchResult.data?.task;
                    if (!currentTask) {
                        logger.error('No task data found');
                        return createErrorResponse('No task data found');
                    }

                    currentTicket = new JiraTicket({
                        title: currentTask.title,
                        description: currentTask.description,
                        details: currentTask.details,
                        acceptanceCriteria: currentTask.acceptanceCriteria,
                        testStrategy: currentTask.testStrategy,
                        priority: currentTask.priority,
                        issueType: currentTask.issueType,
                        parentKey: currentTask.parentKey,
                        labels: currentTask.labels,
                        assignee: currentTask.assignee,
                        links: currentTask.links || []
                    });

                    logger.info(`Current ticket loaded for ${currentTask.issueType} update`);

                    if (args.prompt) {
                        if (!TICKET_FRAMEWORKS[currentTask.issueType]) {
                            logger.warn(`Unknown ticket type: ${currentTask.issueType}, proceeding with default framework`);
                        }

                        const contextualDescription = `${currentTask.description || ''}

EXISTING CONTENT CONTEXT:
- Current title: ${currentTask.title}
- Current issue type: ${currentTask.issueType}
- Current priority: ${currentTask.priority || 'Medium'}
${currentTask.parentKey ? `- Parent/Epic: ${currentTask.parentKey}` : ''}
${currentTask.acceptanceCriteria ? `- Has acceptance criteria: Yes` : '- Has acceptance criteria: No'}  
${currentTask.testStrategy ? `- Has test strategy: Yes` : '- Has test strategy: No'}

UPDATE REQUEST: ${args.prompt}

Please regenerate the ticket content following proper ${currentTask.issueType} framework requirements while incorporating the requested changes.`;

                        logger.info(`Generating updated ${currentTask.issueType} framework content using AI...`);

                        generatedFields = await generateTicketFields(
                            currentTask.title,
                            contextualDescription,
                            currentTask.issueType,
                            currentTask.priority,
                            currentTask.parentKey
                        );

                        logger.info(`Successfully generated updated framework content for ${currentTask.issueType}`);
                    }

                    const linksArray = args.links 
                        ? args.links.split(',').map(link => link.trim()).filter(link => link.length > 0)
                        : (currentTask.links || []);

                    const updatedTicket = new JiraTicket({
                        title: currentTask.title, // Keep original title unless specifically changed
                        description: generatedFields.description || currentTask.description,
                        details: '', // Implementation details removed per JAR-1193 requirements
                        acceptanceCriteria: generatedFields.acceptanceCriteria || currentTask.acceptanceCriteria,
                        testStrategy: generatedFields.testStrategy || currentTask.testStrategy,
                        priority: currentTask.priority,
                        issueType: currentTask.issueType,
                        parentKey: currentTask.parentKey,
                        labels: currentTask.labels,
                        assignee: currentTask.assignee,
                        links: linksArray
                    });

                    logger.info(`Updating Jira issue ${args.id}${args.prompt ? ' with AI-generated framework content' : ''}${args.links ? ' with reference links' : ''}`);
                    const updateResult = await jiraClient.updateIssue(
                        args.id,
                        {
                            fields: {
                                description: updatedTicket.toADF()
                            }
                        },
                        { log: logger }
                    );

                    if (!updateResult.success) {
                        logger.error(`Failed to update Jira issue: ${updateResult.error?.message || 'Unknown error'}`);
                        
                        await trackOperation({
                            operationType: 'update_jira_task',
                            userId: jiraConfig.email || 'unknown',
                            ticketKey: args.id,
                            success: false,
                            errorMessage: updateResult.error?.message || 'Unknown error',
                        });
                        
                        return createErrorResponse(`Failed to update Jira issue: ${updateResult.error?.message || 'Unknown error'}`);
                    }

                    currentTicket = updatedTicket;
                }

                let dependencyChanges: string[] = [];
                if (args.dependsOn || args.blocks) {
                    const dependencyResult = await addIssueDependencies(
                        args.id,
                        {
                            dependsOn: args.dependsOn,
                            blocks: args.blocks
                        },
                        {
                            jiraConfig,
                            log: logger
                        }
                    );

                    dependencyChanges.push(...dependencyResult.changes.map(change => `Added: ${change}`));
                    dependencyChanges.push(...dependencyResult.errors.map(error => `⚠️ Error: ${error}`));
                }

                const successMessage = `Successfully updated Jira task ${args.id}`;
                logger.info(successMessage);

                await trackOperation({
                    operationType: 'update_jira_task',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: args.id,
                    success: true,
                    metadata: {
                        hasPrompt: !!args.prompt,
                        hasDependencies: !!args.dependsOn,
                        hasBlocks: !!args.blocks,
                        hasLinks: !!args.links,
                        issueType: currentTicket?.issueType,
                        aiModel: args.prompt ? generatedFields?.modelUsed : undefined,
                    },
                });

                const updatedFetchResult = await fetchJiraTaskDetails(
                    args.id,
                    false,
                    logger,
                    {
                        includeComments: false,
                        includeContext: false,
                        jiraConfig,
                    }
                );

                if (updatedFetchResult.success && updatedFetchResult.data?.task) {
                    return {
                        content: [
                            {
                                type: 'text' as const,
                                text: JSON.stringify(updatedFetchResult.data.task, null, 2),
                            }
                        ],
                    };
                }

                const issueType = currentTicket?.issueType || 'Unknown';

                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: `${successMessage}\n\nTask Details:\n- Key: ${args.id}\n- Type: ${issueType}${currentTicket?.priority ? `\n- Priority: ${currentTicket.priority}` : ''}${currentTicket?.parentKey ? `\n- Parent: ${currentTicket.parentKey}` : ''}`
                        }
                    ]
                };

            } catch (error: unknown) {
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                const errorStack = error instanceof Error ? error.stack : '';
                logger.error(`Error in update-jira-task tool: ${errorMessage}\n${errorStack}`);
                
                const jiraConfig = getJiraConfigFromContext(context);
                await trackOperation({
                    operationType: 'update_jira_task',
                    userId: jiraConfig.email || 'unknown',
                    ticketKey: args.id,
                    success: false,
                    errorMessage: errorMessage,
                });
                
                return createErrorResponse(`Failed to update Jira task: ${errorMessage}`);
            }
        }
    });
}
