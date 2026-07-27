/**
 * jira-ticket.ts
 *
 * Class for managing Jira ticket data and converting between Task Master and Jira formats.
 * This class helps standardize Jira ticket operations by providing methods to:
 * 1. Convert markdown content to Atlassian Document Format (ADF)
 * 2. Format task data into proper Jira API request format
 * 3. Handle panel content formatting (details, acceptance criteria, test strategy)
 */

import { 
    JiraTicketData, 
    TaskMasterTask, 
    ADFDocument, 
    ADFNode, 
    JiraIssue, 
    JiraCreateIssueRequest,
    JiraComment
} from '../../types/jira.js';

/**
 * Class representing a Jira ticket with conversion utilities
 */
export class JiraTicket {
    public title: string;
    public description: string;
    public details: string;
    public acceptanceCriteria: string;
    public testStrategy: string;
    public priority: string;
    public issueType: string;
    public parentKey: string;
    public labels: string[];
    public assignee: string;
    public jiraKey: string;
    public dependencies: string[];
    public status: string;
    public attachments: any[];
    public comments: any[];
    public relatedContext: any;
    public created: string;
    public updated: string;
    public siteUrl: string;
    public issueLinks: any[];
    public links: string[];

    /**
     * Normalize various priority inputs to Jira display names
     */
    private static normalizePriority(value?: string): string {
        if (!value) return 'Medium';
        const normalized = String(value).trim().toLowerCase();
        const mapping: Record<string, string> = {
            highest: 'Highest',
            high: 'High',
            medium: 'Medium',
            low: 'Low',
            lowest: 'Lowest',
            p0: 'Highest',
            p1: 'High',
            p2: 'Medium',
            p3: 'Low',
            p4: 'Lowest',
            urgent: 'Highest',
            normal: 'Medium'
        };
        return mapping[normalized] || (value.charAt(0).toUpperCase() + value.slice(1));
    }

    /**
     * Create a new JiraTicket
     * @param data - Initial ticket data
     */
    constructor(data: JiraTicketData & { 
        created?: string; 
        updated?: string; 
        issueLinks?: any[]; 
        relatedContext?: any 
    } = {} as any) {
        this.title = data.title || '';
        this.description = data.description || '';
        this.details = data.details || '';
        this.acceptanceCriteria = data.acceptanceCriteria || '';
        this.testStrategy = data.testStrategy || '';
        this.priority = JiraTicket.normalizePriority(data.priority);
        this.issueType = data.issueType || 'Task';
        this.parentKey = data.parentKey || '';
        this.labels = data.labels || [];
        this.assignee = data.assignee || '';
        this.jiraKey = data.jiraKey || '';
        this.dependencies = data.dependencies || [];
        this.status = data.status || 'To Do';
        this.attachments = data.attachments || [];
        this.comments = data.comments || [];
        this.relatedContext = data.relatedContext || null;
        this.created = data.created || '';
        this.updated = data.updated || '';
        this.siteUrl = data.siteUrl || '';
        this.issueLinks = data.issueLinks || [];
        this.links = data.links || [];
    }

    /**
     * Update multiple ticket properties at once
     * @param data - Object containing properties to update
     * @returns This instance for chaining
     */
    update(data: Partial<JiraTicketData & { implementationDetails?: string; testStrategyTdd?: string }> = {}): JiraTicket {
        if (data.title !== undefined) {
            this.title = data.title;
        }

        if (data.description !== undefined) {
            this.description = data.description;
        }

        if (
            data.details !== undefined ||
            data.implementationDetails !== undefined
        ) {
            this.details = data.details || data.implementationDetails || '';
        }

        if (data.acceptanceCriteria !== undefined) {
            this.acceptanceCriteria = data.acceptanceCriteria;
        }

        if (data.testStrategy !== undefined || data.testStrategyTdd !== undefined) {
            this.testStrategy = data.testStrategy || data.testStrategyTdd || '';
        }

        if (data.priority !== undefined) {
            this.priority = JiraTicket.normalizePriority(data.priority);
        }

        if (data.issueType !== undefined) {
            this.issueType = data.issueType || 'Task';
        }

        if (data.parentKey !== undefined) {
            this.parentKey = data.parentKey;
        }

        if (data.labels !== undefined) {
            this.labels = Array.isArray(data.labels) ? data.labels : [];
        }

        if (data.assignee !== undefined) {
            this.assignee = data.assignee;
        }

        if (data.jiraKey !== undefined) {
            this.jiraKey = data.jiraKey;
        }

        if (data.dependencies !== undefined) {
            this.dependencies = Array.isArray(data.dependencies)
                ? data.dependencies
                : [];
        }

        if (data.status !== undefined) {
            this.status = data.status;
        }

        if (data.attachments !== undefined) {
            this.attachments = Array.isArray(data.attachments)
                ? data.attachments
                : [];
        }

        if (data.comments !== undefined) {
            this.comments = Array.isArray(data.comments) ? data.comments : [];
        }

        if (data.relatedContext !== undefined) {
            this.relatedContext = data.relatedContext;
        }

        if (data.created !== undefined) {
            this.created = data.created;
        }

        if (data.updated !== undefined) {
            this.updated = data.updated;
        }

        if (data.issueLinks !== undefined) {
            this.issueLinks = Array.isArray(data.issueLinks) ? data.issueLinks : [];
        }

        return this;
    }

    /**
     * Format user stories into structured sections with bullet points and bold key phrases
     * @param text - Text potentially containing user story markers
     * @returns Array of ADF nodes representing formatted user stories
     */
    private _formatUserStoriesAsNodes(text: string): { processedText: string; userStoryNodes: ADFNode[] } {
        if (!text) return { processedText: text, userStoryNodes: [] };

        const userStoryNodes: ADFNode[] = [];
        let storyCount = 0;

        // Helper to extract a short descriptive title from an "I want ..." clause
        const extractTitleFromIWant = (content: string): string | null => {
            const iWant = content.match(/\bI want\s+([^\n,.]+(?:[\s\S]*?))(?:\.|,|\n|$)/i);
            if (!iWant) return null;
            const raw = iWant[1].trim();
            // Normalize spacing and casing
            const cleaned = raw.replace(/\s+/g, ' ').trim();
            return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
        };

        // Process only fenced code blocks (legacy [USER_STORY_*] markers removed)
        let remainingText = text;

        // Process fenced code blocks that look like user stories
        // We consider a code block a user story if:
        //  - The fence info string includes "user-story" (optionally followed by a title), OR
        //  - The content contains As a / I want / so that (any order)
        // Note: BDD scenarios are now handled separately in acceptance criteria
        const fenceRegex = /```([^\n]*)\n([\s\S]*?)\n```/g;
        remainingText = remainingText.replace(fenceRegex, (fullMatch: string, fenceInfo: string, inner: string) => {
            const info = String(fenceInfo || '').trim();
            const content = String(inner || '').trim();
            const hasUserStoryByLang = /\buser-story\b/i.test(info);
            const hasAsAIwantSoThat = /As a/i.test(content) && /I want/i.test(content) && /so that/i.test(content);
            
            // Only treat as user story if it has the actual user story structure
            if (!hasAsAIwantSoThat) {
                // Not a user story code block; keep it in the main text
                return fullMatch;
            }

            storyCount++;

            // Extract title from the fence info if provided after "user-story"
            let titleFromFence: string | null = null;
            if (hasUserStoryByLang) {
                // Accept formats like: "user-story My Title" or "user-story: My Title"
                const afterTag = info.replace(/^[\s`]*user-story\b[:\s-]*/i, '');
                const cleaned = afterTag.trim();
                if (cleaned && !/^\w*\s*$/.test(cleaned)) {
                    titleFromFence = cleaned;
                } else if (cleaned) {
                    titleFromFence = cleaned;
                }
            }

            // Fallback: synthesize a descriptive title from the I want ... clause
            const titleFromIWant = extractTitleFromIWant(content);
            const titleNode: ADFNode = {
                type: 'paragraph',
                content: [
                    {
                        type: 'text',
                        text: storyCount > 1 ? `User Story ${storyCount}` : 'User Story',
                        marks: [{ type: 'strong' }]
                    }
                ]
            };
            userStoryNodes.push(titleNode);

            // Split content into lines and also split inline user stories
            let lines = content.split('\n').map(line => line.trim()).filter(line => line);
            
            // Handle inline format: "As a user, I want feature, so that benefit"
            const processedLines: string[] = [];
            for (const line of lines) {
                if (/As a.*I want.*so that/i.test(line)) {
                    // Split inline user story into separate parts
                    const parts = line.split(/(?=\s*,?\s*I want)|(?=\s*,?\s*so that)/i);
                    for (const part of parts) {
                        const cleanPart = part.replace(/^\s*,?\s*/, '').trim();
                        if (cleanPart) {
                            processedLines.push(cleanPart);
                        }
                    }
                } else {
                    processedLines.push(line);
                }
            }
            
            const userStoryLines = processedLines.filter(line => 
                /^As a/i.test(line) || /^I want/i.test(line) || /^So that/i.test(line)
            );

            if (userStoryLines.length > 0) {
                // Create bullet list for user story
                const bulletListNode: ADFNode = {
                    type: 'bulletList',
                    content: userStoryLines.map(line => {
                        // Format with bold key phrases
                        const bulletContent: any[] = [];
                        
                        if (/^As a/i.test(line)) {
                            bulletContent.push(
                                { type: 'text', text: 'As a', marks: [{ type: 'strong' }] },
                                { type: 'text', text: line.replace(/^As a/i, '') }
                            );
                        } else if (/^I want/i.test(line)) {
                            bulletContent.push(
                                { type: 'text', text: 'I want', marks: [{ type: 'strong' }] },
                                { type: 'text', text: line.replace(/^I want/i, '') }
                            );
                        } else if (/^So that/i.test(line)) {
                            bulletContent.push(
                                { type: 'text', text: 'So that', marks: [{ type: 'strong' }] },
                                { type: 'text', text: line.replace(/^So that/i, '') }
                            );
                        } else {
                            bulletContent.push({ type: 'text', text: line });
                        }

                        return {
                            type: 'listItem',
                            content: [{
                                type: 'paragraph',
                                content: bulletContent
                            }]
                        };
                    })
                };
                userStoryNodes.push(bulletListNode);
            }

            // Remove this block from main text
            return '';
        });

        return { processedText: remainingText.trim(), userStoryNodes };
    }

    /**
     * Normalize markdown text by handling various formatting edge cases
     * @param text - Markdown text to normalize
     * @returns Normalized markdown text
     */
    static normalizeMarkdown(text: string): string {
        if (!text) return '';

        text = String(text);

        text = text
            // Normalize line endings
            .replace(/\r\n/g, '\n')
            .replace(/\r/g, '\n')
            // Fix multiple consecutive newlines
            .replace(/\n{3,}/g, '\n\n')
            // Ensure headers have proper spacing
            .replace(/^(#{1,6})\s*(.+)$/gm, '$1 $2')
            // Ensure list items have proper spacing
            // IMPORTANT: Do not treat lines starting with bold ("**text**") as list items
            // Only match a single bullet marker that is NOT immediately followed by the same marker (e.g., prevent matching "**" as a bullet)
            // Require at least one space/tab after the bullet ([ \t]+) so that lines starting with
            // italic markup like *italic text* are not mistakenly treated as list items.
            // Support both standard markdown bullets and Unicode bullets
            .replace(/^(\s*)([-*+•])(?!\2)[ \t]+(.+)$/gm, '$1$2 $3')
            .replace(/^(\s*\d+\.)\s*(.+)$/gm, '$1 $2')
            // Clean up extra whitespace
            .replace(/[ \t]+$/gm, '') // Remove trailing whitespace
            .replace(/^\s*\n/, '') // Remove leading newlines
            .replace(/\n\s*$/, ''); // Remove trailing newlines and whitespace

        return text;
    }

    /**
     * Parse markdown text into ADF nodes
     * @param text - Markdown text to parse
     * @returns Array of ADF nodes
     */
    static parseMarkdownToNodes(text: string): ADFNode[] {
        if (!text) return [];

        const lines = text.split('\n');
        const nodes: ADFNode[] = [];
        let currentParagraph: string[] = [];
        let inCodeBlock = false;
        let codeBlockLanguage = '';
        let codeBlockContent: string[] = [];

        const flushParagraph = () => {
            if (currentParagraph.length > 0) {
                // Join lines with spaces instead of newlines to avoid embedded \n in ADF
                const paragraphText = currentParagraph.join(' ').trim();
                if (paragraphText) {
                    const content = JiraTicket.parseInlineFormattingStatic(paragraphText);
                    if (content.length > 0) {
                        nodes.push({
                            type: 'paragraph',
                            content
                        });
                    }
                }
                currentParagraph = [];
            }
        };

        const flushCodeBlock = () => {
            if (codeBlockContent.length > 0) {
                const codeText = codeBlockContent.join('\n');
                nodes.push({
                    type: 'codeBlock',
                    attrs: { language: codeBlockLanguage || null },
                    content: [
                        {
                            type: 'text',
                            text: codeText
                        }
                    ]
                });
                codeBlockContent = [];
                codeBlockLanguage = '';
            }
        };

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];

            // Handle code blocks
            if (line.startsWith('```')) {
                if (!inCodeBlock) {
                    flushParagraph();
                    inCodeBlock = true;
                    codeBlockLanguage = line.substring(3).trim();
                } else {
                    flushCodeBlock();
                    inCodeBlock = false;
                }
                continue;
            }

            if (inCodeBlock) {
                codeBlockContent.push(line);
                continue;
            }

            // Handle markdown tables
            const tableResult = JiraTicket.parseMarkdownTableToADF(lines, i);
            if (tableResult) {
                flushParagraph();
                nodes.push(tableResult.node);
                i += tableResult.linesConsumed - 1;
                continue;
            }

            // Handle headers
            const headerMatch = line.match(/^(#{1,6})\s+(.+)$/);
            if (headerMatch) {
                flushParagraph();
                const level = headerMatch[1].length;
                const headerText = headerMatch[2];
                nodes.push({
                    type: 'heading',
                    attrs: { level },
                    content: JiraTicket.parseInlineFormattingStatic(headerText)
                });
                continue;
            }

            // Handle bullet lists (standard markdown bullets and Unicode bullets)
            const bulletMatch = line.match(/^(\s*)([-*+•])(?!\2)\s+(.+)$/);
            if (bulletMatch) {
                flushParagraph();
                const listText = bulletMatch[3];
                
                // Create or find existing bullet list
                let bulletList = nodes[nodes.length - 1];
                if (!bulletList || bulletList.type !== 'bulletList') {
                    bulletList = {
                        type: 'bulletList',
                        content: []
                    };
                    nodes.push(bulletList);
                }

                bulletList.content!.push({
                    type: 'listItem',
                    content: [
                        {
                            type: 'paragraph',
                            content: JiraTicket.parseInlineFormattingStatic(listText)
                        }
                    ]
                });
                continue;
            }

            // Handle numbered lists
            const numberedMatch = line.match(/^(\s*)\d+\.\s+(.+)$/);
            if (numberedMatch) {
                flushParagraph();
                const listText = numberedMatch[2];
                
                // Create or find existing ordered list
                let orderedList = nodes[nodes.length - 1];
                if (!orderedList || orderedList.type !== 'orderedList') {
                    orderedList = {
                        type: 'orderedList',
                        content: []
                    };
                    nodes.push(orderedList);
                }

                orderedList.content!.push({
                    type: 'listItem',
                    content: [
                        {
                            type: 'paragraph',
                            content: JiraTicket.parseInlineFormattingStatic(listText)
                        }
                    ]
                });
                continue;
            }


            // Handle empty lines (paragraph breaks)
            if (line.trim() === '') {
                flushParagraph();
                continue;
            }

            // CRITICAL FIX: Treat lines that start with bold/italic formatting as separate paragraphs
            // This prevents embedded newlines in ADF text nodes that break Jira rendering
            const startsWithBoldOrItalic = line.trim().match(/^\*\*[^*]*\*\*|^\*[^*]*\*/);
            if (startsWithBoldOrItalic && currentParagraph.length > 0) {
                // Flush current paragraph before starting a new one for formatted content
                flushParagraph();
            }

            // Regular paragraph content
            currentParagraph.push(line);
            
            // If this line starts with bold/italic formatting, treat it as a complete paragraph
            if (startsWithBoldOrItalic) {
                flushParagraph();
            }
        }

        flushParagraph();
        if (inCodeBlock) {
            flushCodeBlock();
        }

        return nodes;
    }

    /**
     * Create a panel with given type, title, and content
     * @param panelType - Type of panel ('info', 'note', 'warning', 'error', 'success')
     * @param title - Panel title
     * @param content - Panel content in markdown
     * @returns ADF panel node
     */
    private _createPanel(panelType: string, title: string, content: string): ADFNode {
        const panelContent: ADFNode[] = [];
        
        if (title) {
            panelContent.push({
                type: 'paragraph',
                content: [
                    {
                        type: 'text',
                        text: title,
                        marks: [{ type: 'strong' }]
                    }
                ]
            });
        }
        
        if (content) {
            const contentNodes = JiraTicket.parseMarkdownToNodes(content);
            panelContent.push(...contentNodes);
        }
        
        return {
            type: 'panel',
            attrs: { panelType },
            content: panelContent
        };
    }

    /**
     * Format reference links section as ADF nodes
     * @param links - Array of URLs to format
     * @returns Array of ADF nodes for the links section
     */
    private _formatLinksSection(links: string[]): ADFNode[] {
        const nodes: ADFNode[] = [];
        
        // Add "References" header
        nodes.push({
            type: 'heading',
            attrs: { level: 3 },
            content: [
                {
                    type: 'text',
                    text: 'References'
                }
            ]
        });
        
        const listItems: ADFNode[] = links.map(url => {
            let linkText = url;
            try {
                const urlObj = new URL(url);
                linkText = urlObj.hostname;
            } catch (e) {
                linkText = url;
            }
            
            return {
                type: 'listItem',
                content: [
                    {
                        type: 'paragraph',
                        content: [
                            {
                                type: 'text',
                                text: linkText,
                                marks: [{ type: 'link', attrs: { href: url } }]
                            }
                        ]
                    }
                ]
            };
        });
        
        nodes.push({
            type: 'bulletList',
            content: listItems
        });
        
        return nodes;
    }

    /**
     * Convert ticket data to ADF format for Jira API
     * @returns ADF document
     */
    toADF(): ADFDocument {
        const content: ADFNode[] = [];

        // Add main description
        if (this.description) {
            // Process user stories and extract them as formatted nodes
            const { processedText, userStoryNodes } = this._formatUserStoriesAsNodes(this.description);
            
            if (userStoryNodes.length > 0) {
                content.push(...userStoryNodes);
            }

            if (processedText) {
                const normalizedDescription = JiraTicket.normalizeMarkdown(processedText);
                const descriptionNodes = JiraTicket.parseMarkdownToNodes(normalizedDescription);
                content.push(...descriptionNodes);
            }
        }

        if (this.links && this.links.length > 0) {
            content.push(...this._formatLinksSection(this.links));
        }

        if (this.acceptanceCriteria) {
            content.push(this._createPanel('success', 'Acceptance Criteria', this.acceptanceCriteria));
        }

        if (this.testStrategy) {
            content.push(this._createPanel('note', 'Test Strategy (TDD)', this.testStrategy));
        }

        return {
            version: 1,
            type: 'doc',
            content
        };
    }

    /**
     * Convert to Jira API request format
     * @param projectKey - The Jira project key to create the issue in
     * @returns Jira create/update request data
     */
    toJiraRequestData(projectKey?: string): JiraCreateIssueRequest {
        const fields: any = {
            project: {
                key: projectKey
            },
            summary: this.title,
            description: this.toADF(),
            issuetype: {
                name: this.issueType
            }
        };

        if (this.priority && this.priority !== 'Medium') {
            fields.priority = {
                name: this.priority
            };
        }

        if (this.assignee) {
            fields.assignee = {
                accountId: this.assignee
            };
        }

        if (this.parentKey) {
            fields.parent = {
                key: this.parentKey
            };
        }

        if (this.labels && this.labels.length > 0) {
            fields.labels = this.labels;
        }

        return { fields };
    }

    /**
     * Convert to Task Master format
     * @returns Task Master task object
     */
    toTaskMasterFormat(): TaskMasterTask {
        return {
            id: this.jiraKey,
            jiraKey: this.jiraKey,
            title: this.title,
            description: this.description,
            status: this.status,
            priority: this.priority.toLowerCase(),
            assignee: this.assignee,
            labels: this.labels,
            dependencies: this.dependencies,
            subtasks: [], // Will be populated externally if needed
            parentKey: this.parentKey,
            issueType: this.issueType,
            created: this.created,
            updated: this.updated,
            acceptanceCriteria: this.acceptanceCriteria,
            testStrategy: this.testStrategy,
            details: this.details,
            attachments: this.attachments,
            comments: this.comments,
            relatedContext: this.relatedContext,
            siteUrl: this.siteUrl
        };
    }

    /**
     * Extract panels from ADF description
     * @param description - ADF description object
     * @returns Object with extracted panel content
     */
    static extractPanelsFromDescription(description: any): { details: string; acceptanceCriteria: string; testStrategy: string; mainDescription: string } {
        const result = {
            details: '',
            acceptanceCriteria: '',
            testStrategy: '',
            mainDescription: ''
        };

        if (!description || !description.content) {
            return result;
        }

        const mainContent: any[] = [];

        for (const node of description.content) {
            if (node.type === 'panel') {
                const panelText = this.extractTextFromNodes(node.content || []);
                const panelType = node.attrs?.panelType;
                
                // Extract title and content
                let title = '';
                let content = panelText;
                
                if (node.content && node.content.length > 0) {
                    const firstNode = node.content[0];
                    if (firstNode.type === 'paragraph' && firstNode.content && firstNode.content.length > 0) {
                        const firstText = firstNode.content[0];
                        if (firstText.marks && firstText.marks.some((mark: any) => mark.type === 'strong')) {
                            title = firstText.text || '';
                            // Extract remaining content after title
                            const remainingNodes = [...node.content];
                            remainingNodes.shift(); // Remove title paragraph
                            content = this.extractTextFromNodes(remainingNodes);
                        }
                    }
                }

                // Categorize based on title and panel type
                const titleLower = title.toLowerCase();
                
                if (titleLower.includes('implementation') || titleLower.includes('details')) {
                    result.details = content;
                } else if (titleLower.includes('acceptance') || titleLower.includes('criteria')) {
                    result.acceptanceCriteria = content;
                } else if (titleLower.includes('test') || titleLower.includes('tdd')) {
                    result.testStrategy = content;
                } else {
                    // Fallback based on panel type
                    if (panelType === 'info' && !result.details) {
                        result.details = content;
                    } else if (panelType === 'success' && !result.acceptanceCriteria) {
                        result.acceptanceCriteria = content;
                    } else if (panelType === 'note' && !result.testStrategy) {
                        result.testStrategy = content;
                    }
                }
            } else {
                mainContent.push(node);
            }
        }

        result.mainDescription = this.extractTextFromNodes(mainContent);
        return result;
    }

    /**
     * Extract text content from ADF nodes
     * @param nodes - Array of ADF nodes
     * @returns Plain text string
     */
    static extractTextFromNodes(nodes: ADFNode[], isInlineParagraph = false): string {
        if (!nodes || !Array.isArray(nodes)) {
            return '';
        }

        const textParts: string[] = [];

        for (const node of nodes) {
            switch (node.type) {
                case 'paragraph':
                    if (node.content) {
                        // For paragraph content, join text nodes without line breaks
                        const paragraphText = this.extractTextFromNodes(node.content, true);
                        if (paragraphText.trim()) {
                            textParts.push(paragraphText);
                        }
                    }
                    break;
                case 'text':
                    if (node.text) {
                        let text = node.text;
                        
                        // Apply formatting marks
                        if (node.marks && Array.isArray(node.marks)) {
                            for (const mark of node.marks) {
                                switch (mark.type) {
                                    case 'strong':
                                        text = `**${text}**`;
                                        break;
                                    case 'em':
                                        text = `*${text}*`;
                                        break;
                                    case 'code':
                                        text = `\`${text}\``;
                                        break;
                                    case 'link':
                                        const href = mark.attrs?.href || '#';
                                        text = `[${text}](${href})`;
                                        break;
                                    // Add other mark types as needed
                                }
                            }
                        }
                        
                        textParts.push(text);
                    }
                    break;
                case 'heading':
                    if (node.content) {
                        const level = (typeof node.attrs?.level === 'number' ? node.attrs.level : 1);
                        const headingText = this.extractTextFromNodes(node.content, true);
                        const headerPrefix = '#'.repeat(level);
                        textParts.push(`${headerPrefix} ${headingText}`);
                    }
                    break;
                case 'bulletList':
                    if (node.content) {
                        for (const listItem of node.content) {
                            if (listItem.type === 'listItem' && listItem.content) {
                                // List item content should be treated as a single line
                                const itemText = this.extractTextFromNodes(listItem.content, true);
                                if (itemText.trim()) {
                                    textParts.push(`- ${itemText}`);
                                }
                            }
                        }
                    }
                    break;
                case 'orderedList':
                    if (node.content) {
                        for (let i = 0; i < node.content.length; i++) {
                            const listItem = node.content[i];
                            if (listItem.type === 'listItem' && listItem.content) {
                                // List item content should be treated as a single line
                                const itemText = this.extractTextFromNodes(listItem.content, true);
                                if (itemText.trim()) {
                                    textParts.push(`${i + 1}. ${itemText}`);
                                }
                            }
                        }
                    }
                    break;
                case 'taskList':
                    if (node.content) {
                        for (const taskItem of node.content) {
                            if (taskItem.type === 'taskItem' && taskItem.content) {
                                // Convert task item to checkbox based on state
                                const itemText = this.extractTextFromNodes(taskItem.content, true);
                                if (itemText.trim()) {
                                    const isChecked = taskItem.attrs?.state === 'DONE';
                                    const checkbox = isChecked ? '[x]' : '[ ]';
                                    textParts.push(`- ${checkbox} ${itemText}`);
                                }
                            }
                        }
                    }
                    break;
                case 'codeBlock':
                    if (node.content) {
                        const codeText = this.extractTextFromNodes(node.content, true);
                        const language = node.attrs?.language || '';
                        textParts.push(`\`\`\`${language}\n${codeText}\n\`\`\``);
                    }
                    break;
                case 'mediaSingle':
                    if (node.content) {
                        for (const child of node.content) {
                            if (child.type === 'media' && child.attrs) {
                                textParts.push(`[image: ${child.attrs.alt || 'attachment'}]`);
                            }
                        }
                    }
                    break;
                default:
                    if (node.content) {
                        const nestedText = this.extractTextFromNodes(node.content);
                        if (nestedText.trim()) {
                            textParts.push(nestedText);
                        }
                    }
                    break;
            }
        }

        // If we're processing inline paragraph content, join without line breaks
        // Otherwise, join with appropriate line breaks for block-level elements
        if (isInlineParagraph) {
            return textParts.join('');
        } else {
            // For block-level elements, we need to be smarter about spacing
            // List items should be separated by single newlines, other blocks by double newlines
            let result = '';
            for (let i = 0; i < textParts.length; i++) {
                const part = textParts[i];
                if (i > 0) {
                    // If current or previous part is a list item, use single newline
                    const isCurrentListItem = part.startsWith('- ') || /^\d+\. /.test(part);
                    const isPreviousListItem = textParts[i - 1].startsWith('- ') || /^\d+\. /.test(textParts[i - 1]);
                    
                    if (isCurrentListItem || isPreviousListItem) {
                        result += '\n';
                    } else {
                        result += '\n\n';
                    }
                }
                result += part;
            }
            return result.trim();
        }
    }

    /**
     * Extract comments from Jira comment objects
     * @param comments - Array of Jira comment objects
     * @returns Array of simplified comment objects
     */
    static extractCommentsFromJira(comments: JiraComment[]): any[] {
        if (!comments || !Array.isArray(comments)) {
            return [];
        }

        return comments.map(comment => ({
            id: comment.id,
            author: comment.author?.displayName || 'Unknown',
            authorEmail: comment.author?.emailAddress || '',
            body: this.extractTextFromNodes(comment.body?.content || []),
            created: comment.created,
            updated: comment.updated
        }));
    }

    /**
     * Convert Jira priority to Task Master format
     * @param jiraPriority - Jira priority object
     * @returns Task Master priority string
     */
    static convertJiraPriorityToTaskMaster(jiraPriority: any): string {
        if (!jiraPriority || !jiraPriority.name) {
            return 'medium';
        }
        return jiraPriority.name.toLowerCase();
    }

    /**
     * Convert Jira status to Task Master format
     * @param jiraStatus - Jira status object
     * @returns Task Master status string
     */
    static convertJiraStatusToTaskMaster(jiraStatus: any): string {
        if (!jiraStatus || !jiraStatus.name) {
            return 'pending';
        }

        const statusName = jiraStatus.name.toLowerCase();

        if (statusName.includes('done') || statusName.includes('closed') || statusName.includes('resolved')) {
            return 'done';
        } else if (statusName.includes('review')) {
            return 'in-review';
        } else if (statusName.includes('progress') || statusName.includes('development')) {
            return 'in-progress';
        } else {
            return 'pending';
        }
    }

    /**
     * Create JiraTicket from Jira issue data
     * @param jiraIssue - Jira issue object
     * @returns JiraTicket instance
     */
    static async fromJiraIssue(jiraIssue: JiraIssue): Promise<JiraTicket> {
        const fields = jiraIssue.fields;

        const panels = this.extractPanelsFromDescription(fields.description);

        const { dependencies, linkDetails } = this.extractDependenciesFromLinks(
            fields.issuelinks || [],
            jiraIssue.key
        );

        let siteUrl = '';
        if (jiraIssue.self) {
            try {
                const parsedUrl = new URL(jiraIssue.self);
                siteUrl = parsedUrl.origin;
            } catch {
                // Ignore URL parsing errors
            }
        }

        const ticket = new JiraTicket({
            title: fields.summary,
            description: panels.mainDescription,
            details: panels.details,
            acceptanceCriteria: panels.acceptanceCriteria,
            testStrategy: panels.testStrategy,
            priority: this.convertJiraPriorityToTaskMaster(fields.priority),
            issueType: fields.issuetype.name,
            parentKey: fields.parent?.key || '',
            labels: fields.labels || [],
            assignee: fields.assignee?.accountId || '',
            jiraKey: jiraIssue.key,
            status: this.convertJiraStatusToTaskMaster(fields.status),
            attachments: fields.attachment || [],
            comments: this.extractCommentsFromJira(fields.comment?.comments || []),
            created: fields.created,
            updated: fields.updated,
            dependencies,
            issueLinks: linkDetails,
            siteUrl
        });

        return ticket;
    }

    /**
     * Extract dependency information from Jira issue links
     * @param issueLinks - Array of Jira issue links
     * @param currentKey - The current issue key to determine link direction
     * @returns Object with dependency arrays and detailed link information
     */
    static extractDependenciesFromLinks(issueLinks: any[], currentKey: string): {
        dependencies: string[];
        blocks: string[];
        linkDetails: Array<{
            type: string;
            direction: 'inward' | 'outward';
            relatedIssue: string;
            relatedSummary?: string;
            linkDescription: string;
        }>;
    } {
        const dependencies: string[] = [];
        const blocks: string[] = [];
        const linkDetails: Array<{
            type: string;
            direction: 'inward' | 'outward';
            relatedIssue: string;
            relatedSummary?: string;
            linkDescription: string;
        }> = [];

        for (const link of issueLinks) {
            const linkType = link.type?.name || 'Unknown';
            const inwardDesc = link.type?.inward || 'inward';
            const outwardDesc = link.type?.outward || 'outward';

            if (link.inwardIssue) {
                const relatedKey = link.inwardIssue.key;
                const relatedSummary = link.inwardIssue.fields?.summary;
                
                linkDetails.push({
                    type: linkType,
                    direction: 'outward',
                    relatedIssue: relatedKey,
                    relatedSummary,
                    linkDescription: `${currentKey} ${outwardDesc} ${relatedKey}`
                });

                if (linkType === 'Blocks') {
                    dependencies.push(relatedKey);
                }
            }

            if (link.outwardIssue) {
                const relatedKey = link.outwardIssue.key;
                const relatedSummary = link.outwardIssue.fields?.summary;
                
                linkDetails.push({
                    type: linkType,
                    direction: 'inward',
                    relatedIssue: relatedKey,
                    relatedSummary,
                    linkDescription: `${currentKey} ${inwardDesc} ${relatedKey}`
                });

                if (linkType === 'Blocks') {
                    blocks.push(relatedKey);
                }
            }
        }

        return { dependencies, blocks, linkDetails };
    }

    /**
     * Convert comment text and optional links to ADF format for Jira comments.
     * This reuses the shared markdown-to-ADF pipeline used by ticket descriptions.
     * 
     * @param text - The comment text (supports markdown: **bold**, *italic*, `code`, [text](url))
     * @param links - Optional array of URLs to include as a References section
     * @returns ADF document suitable for Jira comments
     */
    static commentToADF(text: string, links: string[] = []): ADFDocument {
        const normalizedText = text ? JiraTicket.normalizeMarkdown(text) : '';
        const content: ADFNode[] = normalizedText ? JiraTicket.parseMarkdownToNodes(normalizedText) : [];

        if (links && links.length > 0) {
            content.push({
                type: 'heading',
                attrs: { level: 3 },
                content: [
                    {
                        type: 'text',
                        text: 'References'
                    }
                ]
            });

            const listItems: ADFNode[] = links.map(url => {
                let linkText = url;
                try {
                    const urlObj = new URL(url);
                    linkText = urlObj.hostname;
                } catch (e) {
                    linkText = url;
                }

                return {
                    type: 'listItem',
                    content: [
                        {
                            type: 'paragraph',
                            content: [
                                {
                                    type: 'text',
                                    text: linkText,
                                    marks: [{ type: 'link', attrs: { href: url } }]
                                }
                            ]
                        }
                    ]
                };
            });

            content.push({
                type: 'bulletList',
                content: listItems
            });
        }

        return {
            version: 1,
            type: 'doc',
            content
        };
    }

    /**
     * Splits text at inline code spans and applies the given mark (plus `code`) to each segment.
     * Non-code segments get the parent mark alone; code segments get both the parent mark and `code`.
     * Used to preserve `` `code` `` formatting inside **bold** or *italic* spans.
     */
    private static applyMarkToInlineContent(
        text: string,
        mark: { type: string; attrs?: Record<string, unknown> }
    ): ADFNode[] {
        const result: ADFNode[] = [];
        const codeSpanRegex = /`([^`]+)`/g;
        let lastIdx = 0;
        let m;

        while ((m = codeSpanRegex.exec(text)) !== null) {
            if (m.index > lastIdx) {
                result.push({ type: 'text', text: text.substring(lastIdx, m.index), marks: [mark] });
            }
            result.push({ type: 'text', text: m[1], marks: [mark, { type: 'code' }] });
            lastIdx = codeSpanRegex.lastIndex;
        }

        if (lastIdx < text.length) {
            result.push({ type: 'text', text: text.substring(lastIdx), marks: [mark] });
        }

        return result.length > 0 ? result : [{ type: 'text', text, marks: [mark] }];
    }

    static parseInlineFormattingStatic(text: string): ADFNode[] {
        if (!text) return [];

        const nodes: ADFNode[] = [];
        
        // Capture groups: **bold**, *italic*, `code`, [text](url), plain URLs
        const formatRegex = /(\*\*(.+?)\*\*)|(\*(.+?)\*)|(`(.+?)`)|(\[([^\]]+)\]\(([^)]+)\))|(https?:\/\/[^\s<>"\]\)]+)/g;
        let lastIndex = 0;
        let match;

        while ((match = formatRegex.exec(text)) !== null) {
            if (match.index > lastIndex) {
                nodes.push({
                    type: 'text',
                    text: text.substring(lastIndex, match.index)
                });
            }

            if (match[1]) {
                nodes.push(...JiraTicket.applyMarkToInlineContent(match[2], { type: 'strong' }));
            } else if (match[3]) {
                nodes.push(...JiraTicket.applyMarkToInlineContent(match[4], { type: 'em' }));
            } else if (match[5]) {
                nodes.push({
                    type: 'text',
                    text: match[6],
                    marks: [{ type: 'code' }]
                });
            } else if (match[7]) {
                nodes.push({
                    type: 'text',
                    text: match[8],
                    marks: [{ type: 'link', attrs: { href: match[9] } }]
                });
            } else if (match[10]) {
                nodes.push({
                    type: 'text',
                    text: match[10],
                    marks: [{ type: 'link', attrs: { href: match[10] } }]
                });
            }

            lastIndex = formatRegex.lastIndex;
        }

        if (lastIndex < text.length) {
            nodes.push({
                type: 'text',
                text: text.substring(lastIndex)
            });
        }

        return nodes.length > 0 ? nodes : [{ type: 'text', text: text }];
    }

    /**
     * Parse a single markdown table row into an array of cell strings.
     * Handles rows with or without leading/trailing pipe characters.
     *
     * @param line - A markdown table row like "| A | B | C |"
     * @returns Array of trimmed cell strings
     */
    private static parseTableRow(line: string): string[] {
        let trimmed = line.trim();
        if (trimmed.startsWith('|')) trimmed = trimmed.substring(1);
        if (trimmed.endsWith('|')) trimmed = trimmed.substring(0, trimmed.length - 1);

        if (!trimmed) return [];
        return trimmed.split('|').map(cell => cell.trim());
    }

    /**
     * Detect a markdown table starting at `startIndex` inside `lines` and convert
     * it to an ADF table node.
     *
     * A markdown table consists of:
     *  - A header row containing `|`-separated cells
     *  - A separator row of dashes (optionally with colons for alignment)
     *  - Zero or more data rows
     *
     * @param lines - The full array of lines being parsed
     * @param startIndex - Index of the suspected header row
     * @returns An ADF table node and the number of source lines consumed, or null
     */
    static parseMarkdownTableToADF(lines: string[], startIndex: number): { node: ADFNode; linesConsumed: number } | null {
        if (startIndex >= lines.length - 1) return null;

        const headerLine = lines[startIndex];
        const separatorLine = lines[startIndex + 1];

        if (!headerLine.includes('|')) return null;
        if (!separatorLine || !separatorLine.includes('|') || !/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(separatorLine)) return null;

        const headerCells = this.parseTableRow(headerLine);
        if (headerCells.length === 0) return null;

        const dataRows: string[][] = [];
        let lineIndex = startIndex + 2;
        while (lineIndex < lines.length) {
            const line = lines[lineIndex];
            if (!line.includes('|') || line.trim() === '') break;
            const cells = this.parseTableRow(line);
            if (cells.length === 0) break;
            dataRows.push(cells);
            lineIndex++;
        }

        const tableContent: ADFNode[] = [];

        tableContent.push({
            type: 'tableRow',
            content: headerCells.map(cell => ({
                type: 'tableHeader',
                attrs: {},
                content: [{
                    type: 'paragraph',
                    content: cell.trim()
                        ? JiraTicket.parseInlineFormattingStatic(cell.trim())
                        : [{ type: 'text', text: '' }]
                }]
            }))
        });

        for (const row of dataRows) {
            while (row.length < headerCells.length) {
                row.push('');
            }
            tableContent.push({
                type: 'tableRow',
                content: row.slice(0, headerCells.length).map(cell => ({
                    type: 'tableCell',
                    attrs: {},
                    content: [{
                        type: 'paragraph',
                        content: cell.trim()
                            ? JiraTicket.parseInlineFormattingStatic(cell.trim())
                            : [{ type: 'text', text: '' }]
                    }]
                }))
            });
        }

        return {
            node: {
                type: 'table',
                attrs: { isNumberColumnEnabled: false, layout: 'default' },
                content: tableContent
            },
            linesConsumed: lineIndex - startIndex
        };
    }

    /**
     * Convert test strategy markdown to ADF format with task list checkboxes.
     * Specialized for test strategy comments with scenario headers and action items.
     * 
     * @param markdown - Test strategy markdown with **Test Scenario X:** headers and bullet points
     * @returns ADF document with task lists for action items
     */
    static testStrategyToADF(markdown: string): ADFDocument {
        const lines = markdown.split('\n');
        const content: ADFNode[] = [];
        let currentTaskList: ADFNode[] = [];
        let inScenario = false;
        let taskCounter = 0;

        const flushTaskList = () => {
            if (currentTaskList.length > 0) {
                content.push({
                    type: 'taskList',
                    attrs: {
                        localId: `taskList-${Date.now()}-${taskCounter++}`
                    },
                    content: currentTaskList
                });
                currentTaskList = [];
            }
        };

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();

            const tableResult = JiraTicket.parseMarkdownTableToADF(lines, i);
            if (tableResult) {
                flushTaskList();
                content.push(tableResult.node);
                i += tableResult.linesConsumed - 1;
                continue;
            }

            if (!trimmed) {
                flushTaskList();
                continue;
            }

            if (trimmed.match(/^\*\*(Test )?Scenario \d+:/)) {
                flushTaskList();
                inScenario = true;

                const scenarioText = trimmed.replace(/^\*\*|\*\*$/g, '');
                content.push({
                    type: 'paragraph',
                    content: [{
                        type: 'text',
                        text: scenarioText,
                        marks: [{ type: 'strong' }]
                    }]
                });
                continue;
            }

            if (trimmed.startsWith('- ') && inScenario) {
                const stepText = trimmed.substring(2).trim();
                const inlineContent = JiraTicket.parseInlineFormattingStatic(stepText);

                currentTaskList.push({
                    type: 'taskItem',
                    attrs: {
                        localId: `task-${Date.now()}-${currentTaskList.length}`,
                        state: 'TODO'
                    },
                    content: inlineContent
                });
                continue;
            }

            flushTaskList();
            const inlineContent = JiraTicket.parseInlineFormattingStatic(trimmed);
            content.push({
                type: 'paragraph',
                content: inlineContent
            });
        }

        flushTaskList();

        return {
            type: 'doc',
            version: 1,
            content
        };
    }

} 