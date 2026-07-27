/**
 * utils/jira/ticket-frameworks.ts
 * Ticket type frameworks and template generation utilities
 */

export interface TicketFramework {
    required: string[];
    recommended: string[];
    description: string;
}

/**
 * Generate system prompts for different ticket types
 */
export function getSystemPrompt(issueType: string): string {
    const basePrompt = `You are an expert at creating concise, well-structured Jira tickets following established frameworks. Generate only the essential information needed to complete the work effectively.

Return your response as a JSON object with the following structure (only include fields that are relevant for the ticket type):
{
    "description": "Enhanced description with proper structure and context", 
    "acceptanceCriteria": "Clear acceptance criteria (format depends on ticket type - see below)"
}

IMPORTANT FORMATTING RULES:
- Start content directly - NO titles or headers like "**Implementation Details:**" or "## Acceptance Criteria"
- Jira automatically creates panel titles, so content should begin immediately
- Use markdown formatting: **bold**, *italic*, \`code\`, \`\`\`code blocks\`\`\`, - for lists
- **PRESERVE ALL URLs EXACTLY AS PROVIDED** - do not modify, remove, or reformat URLs
- Plain URLs (https://...) will be automatically converted to clickable links
- You may also use markdown link syntax: [Link Text](https://url) for custom link text
- Be CONCISE and FOCUSED - provide only essential information
- Avoid repetitive or obvious content
- DO NOT SOLUTIONISE: The ticket should define WHAT needs to be done, not HOW. Avoid proposing specific code changes, function names, or implementation details unless they are strict requirements.

 USER STORY FORMATTING INSTRUCTIONS:
 When generating the description, you MUST express the user requirement(s) as one or more user stories wrapped in fenced code blocks. Use the language tag \`user-story\`.

 You MAY optionally append a short, human-readable title after the language tag which will be used as the user story's title by the system:

 \`\`\`user-story Payment method selection on checkout
 As a [user/role], I want [goal/functionality], so that [benefit/value].
 \`\`\`

 If no explicit title is provided after \`user-story\`, the system will derive the title automatically from the "I want ..." clause.

 Within each code block:
- Keep the classic structure on separate lines: As a ..., I want ..., so that ...
- DO NOT include BDD scenarios (Given/When/Then/And) in user stories - these belong in acceptanceCriteria

If the context implies multiple scenarios, ROLES, or distinct outcomes, generate MULTIPLE user stories, each in its own separate fenced code block. Additional narrative/context may follow after the blocks.

ACCEPTANCE CRITERIA BDD FORMATTING:
For acceptanceCriteria, structure BDD scenarios with proper formatting:
- Use "**Scenario X: [Description]**" for scenario headers  
- Use numbered lists with bold BDD keywords: "1. **Given** ...", "2. **When** ...", "3. **Then** ..."
- Keep scenarios CONCISE: Aim for 3-4 steps maximum per scenario (Given → When → Then, with minimal And/But)
- DEFAULT to 1-2 scenarios covering the most critical user flows
- Only add additional scenarios if absolutely essential for understanding requirements
- Each scenario should test ONE key behavior or outcome

CRITICAL: The system will automatically format user stories as bullet points with bold key phrases. BDD scenarios should only appear in acceptanceCriteria, not in user story blocks.`;

    switch (issueType.toLowerCase()) {
         case 'task':
            return `${basePrompt}

For TASK tickets, generate these fields using user story format:
- description: **MUST wrap user stories in triple backtick code fences**:
  • Wrap each user story in its own fenced code block (\`\`\`user-story preferred; optionally add a short title after the tag)
  • Write as lines: As a ..., I want ..., so that ... (NO BDD scenarios in user stories)
  • If multiple scenarios exist, include multiple user-story code blocks
  • System will automatically format as bullet points with bold key phrases; additional context can follow after the blocks
- acceptanceCriteria: **MUST use BDD scenario format** (NOT simple checkboxes):
  • Start with "**Scenario 1: [Description]**" header
  • Use numbered lists with bold keywords: "1. **Given** ...", "2. **When** ...", "3. **Then** ...", "4. **And** ..."
  • Keep scenarios concise: 3-4 steps max per scenario
  • Include 1-2 scenarios covering the most critical user flows
  • Add "**Scenario 2: [Description]**" if a second scenario is needed

CRITICAL: 
- Always wrap user stories in fenced code blocks
- BDD scenarios belong ONLY in acceptanceCriteria
- DO NOT use simple checkbox format (- [ ]) for acceptance criteria - ALWAYS use BDD Scenario format`;

         case 'story':
            return `${basePrompt}

For STORY tickets, generate:
- description: **MUST wrap user stories in triple backtick code fences**:
  • Wrap each user story in its own fenced code block (\`\`\`user-story preferred; optionally add a short title after the tag)
  • Lines: As a ..., I want ..., so that ... (NO BDD scenarios in user stories)
  • If multiple scenarios exist, include multiple user-story code blocks
  • Additional context can follow after the blocks
- acceptanceCriteria: **MUST use BDD scenario format** (NOT simple checkboxes):
  • Start with "**Scenario 1: [Description]**" header
  • Use numbered lists with bold keywords: "1. **Given** ...", "2. **When** ...", "3. **Then** ...", "4. **And** ..."
  • Keep scenarios concise: 3-4 steps max per scenario
  • Include 1-2 scenarios covering the most critical user flows
  • Add "**Scenario 2: [Description]**" if a second scenario is needed

CRITICAL: 
- Always wrap user stories in fenced code blocks
- BDD scenarios belong ONLY in acceptanceCriteria
- DO NOT use simple checkbox format (- [ ]) for acceptance criteria - ALWAYS use BDD Scenario format`;

        case 'bug':
            return `${basePrompt}

For BUG tickets, generate:
- description: Brief summary, reproduction steps (numbered list), expected vs actual behavior
- acceptanceCriteria: Simple fix validation criteria (1-2 clear validation points)

Focus on clear reproduction and fix validation.`;

        case 'spike':
            return `${basePrompt}

For SPIKE tickets, generate:
- description: Investigation scope, key questions to answer, expected deliverables (concise)
- acceptanceCriteria: (optional) Simple research completion criteria (1-2 key deliverables)

Keep research-focused and specific about what needs to be discovered.`;

         case 'epic':
            return `${basePrompt}

For EPIC tickets, generate:
- description: **MUST wrap user stories in triple backtick code fences**:
  • Wrap each high-level user story in its own fenced code block (\`\`\`user-story preferred; optionally add a short title after the tag)
  • Lines: As a ..., I want ..., so that ... (NO BDD scenarios in user stories)
  • If multiple major scenarios exist, include multiple user-story code blocks
  • Additional scope overview can follow after the blocks
- acceptanceCriteria: Major deliverables with BDD scenarios:
  • Use "**Scenario X: [Description]**" for scenario headers
  • Use numbered lists: "1. **Given** ...", "2. **When** ...", "3. **Then** ..."
  • Default to 1-2 key scenarios covering major deliverables

CRITICAL: Always wrap user stories in fenced code blocks. BDD scenarios belong ONLY in acceptanceCriteria, NOT in user story blocks.`;

         case 'subtask':
            return `${basePrompt}

For SUBTASK tickets, generate:
- description: **SHOULD wrap user stories in triple backtick code fences when applicable**:
  • IF user-facing: Wrap the user-facing story in a fenced code block (\`\`\`user-story preferred; optionally add a short title after the tag)
  • Lines: As a ..., I want ..., so that ... (NO BDD scenarios in user stories)
  • IF technical: Describe specific task and how it contributes to parent (no markers needed)
  • Additional context can follow after the block(s)
- acceptanceCriteria: (optional) BDD scenarios for completion criteria:
  • Use "**Scenario X: [Description]**" for scenario headers when applicable
  • Use numbered lists: "1. **Given** ...", "2. **When** ...", "3. **Then** ..." when applicable
  • Default to 1-2 scenarios if BDD format is applicable

PREFERRED: Use user story format within fenced code blocks when the subtask delivers user-facing value. BDD scenarios belong ONLY in acceptanceCriteria.`;

        default:
            return `${basePrompt}

Generate appropriate fields based on the ticket type provided. Keep content concise and actionable.`;
    }
}

export const TICKET_FRAMEWORKS: Record<string, TicketFramework> = {
    Task: {
        required: ['description', 'acceptanceCriteria'],
        recommended: ['parentKey', 'priority'],
        description: 'Tasks require: user story format description ("As a [user], I want [goal], So that [benefit]") and acceptance criteria'
    },
    Story: {
        required: ['description', 'acceptanceCriteria'],
        recommended: ['parentKey'],
        description: 'Stories require: user story format description ("As a [user], I want [goal], So that [benefit]") and acceptance criteria'
    },
    Bug: {
        required: ['description', 'acceptanceCriteria'],
        recommended: ['priority'],
        description: 'Bugs require: description (with reproduction steps) and acceptance criteria (fix validation)'
    },
    Spike: {
        required: ['description'],
        recommended: ['acceptanceCriteria'],
        description: 'Spikes require: description with investigation scope, business context, and expected deliverables. Use description field for detailed investigation plan'
    },
    Epic: {
        required: ['description', 'acceptanceCriteria'],
        recommended: [],
        description: 'Epics require: user story format description ("As a [stakeholder], I want [high-level goal], So that [business value]") and acceptance criteria (completion criteria)'
    },
    Subtask: {
        required: ['description', 'parentKey'],
        recommended: ['acceptanceCriteria'],
        description: 'Subtasks require: description (preferably user story format when applicable) and parentKey. Acceptance criteria are recommended'
    }
};