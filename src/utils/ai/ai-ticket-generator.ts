/**
 * utils/jira/ai-ticket-generator.ts
 * AI-powered ticket field generation utilities
 */

import { generateText } from './ai-services';
import { getSystemPrompt } from '../jira/ticket-frameworks';
import { logger } from '../logger';

/**
 * Robustly extract JSON object from AI response text
 * Handles code fences, nested braces, and trailing text
 */
function extractJsonFromResponse(responseText: string): any {
    const cleanedResponse = responseText.trim();
    
    let jsonText = cleanedResponse.replace(/^```json\s*/, '').replace(/\s*```$/, '');

    try {
        return JSON.parse(jsonText);
    } catch (error) {
        logger.debug('Full response parsing failed, attempting manual JSON extraction');
    }

    const jsonStart = jsonText.indexOf('{');
    if (jsonStart === -1) {
        logger.error(`No JSON object found in response: ${jsonText.substring(0, 200)}...`);
        throw new Error('No JSON object found in response');
    }
    
    let braceCount = 0;
    let jsonEnd = -1;
    let inString = false;
    let escapeNext = false;
    
    for (let i = jsonStart; i < jsonText.length; i++) {
        const char = jsonText[i];
        
        if (escapeNext) {
            escapeNext = false;
            continue;
        }
        
        if (char === '\\' && inString) {
            escapeNext = true;
            continue;
        }
        
        if (char === '"' && !escapeNext) {
            inString = !inString;
            continue;
        }
        
        if (!inString) {
            if (char === '{') {
                braceCount++;
            } else if (char === '}') {
                braceCount--;
                if (braceCount === 0) {
                    jsonEnd = i + 1;
                    break;
                }
            }
        }
    }
    
    if (jsonEnd === -1) {
        logger.error(`No matching closing brace found in response: ${jsonText.substring(0, 200)}...`);
        throw new Error('No matching closing brace found in JSON');
    }
    
    const extractedJson = jsonText.substring(jsonStart, jsonEnd);
    
    try {
        const parsed = JSON.parse(extractedJson);
        logger.debug(`Successfully extracted and parsed JSON object`);
        return parsed;
    } catch (parseError) {
        logger.error(`Failed to parse extracted JSON: ${extractedJson}`);
        logger.error(`Parse error: ${parseError instanceof Error ? parseError.message : 'Unknown error'}`);
        throw new Error(`Failed to parse extracted JSON: ${parseError instanceof Error ? parseError.message : 'Unknown error'}`);
    }
}

/**
 * Generate detailed ticket fields using Claude
 */
export async function generateTicketFields(
    title: string,
    description: string,
    issueType: string,
    priority?: string,
    parentKey?: string
): Promise<{
    description?: string;
    acceptanceCriteria?: string;
    testStrategy?: string;
    modelUsed: string;
}> {
    const systemPrompt = `${getSystemPrompt(issueType)}\n\nDO NOT include implementation details, technical solutioning, or specific code proposals. DO NOT include reference links, external links, or documentation links in the description. Focus on clear user requirements and acceptance criteria only.`;

    const userPrompt = `Generate detailed ticket fields for this ${issueType}:

**Title:** ${title}
${description ? `**Description/Context:** ${description}` : ''}
${priority ? `**Priority:** ${priority}` : ''}
${parentKey ? `**Parent/Epic:** ${parentKey} (this ticket should relate to this parent work)` : ''}

**Requirements:**
- Keep content concise but complete
- Focus on essential information needed to complete the work
- Follow ${issueType} framework requirements
- Provide actionable details without unnecessary verbosity
- DO NOT include "Reference Links", "External Links", or any documentation URLs in the description
- Reference links will be handled separately via a dedicated links parameter
- Focus on clear requirements and acceptance criteria without referencing specific implementation details

Return ONLY a single JSON object with these optional fields:
{
  "description"?: string,
  "acceptanceCriteria"?: string
}`;

    try {
        const { text, modelUsed } = await generateText(userPrompt, systemPrompt, {
            temperature: 0.2,
            maxTokens: 2000
        });

        const generatedFields = extractJsonFromResponse(text);

        return { ...generatedFields, modelUsed };
    } catch (error) {
        logger.error(`Failed to generate ticket fields: ${error}`);
        throw new Error(`Failed to generate ticket fields: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
} 