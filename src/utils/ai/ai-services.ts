import Anthropic, { APIError } from '@anthropic-ai/sdk';
import { logger } from '../logger';

interface GenerateTextOptions {
	model?: string;
	maxTokens?: number;
	temperature?: number;
}

export interface GenerateTextResult {
    text: string;
    modelUsed: string;
}

const FALLBACK_MODEL = 'claude-haiku-4-5';

/**
 * Models that reject non-default temperature/top_p/top_k values with a 400.
 */
const MODELS_REJECTING_NON_DEFAULT_TEMPERATURE = new Set([
    'claude-sonnet-5',
    'claude-opus-4-8',
    'claude-opus-4-7',
    'claude-fable-5'
]);

/**
 * Returns true if the error is an Anthropic overload / 529 that warrants a model fallback.
 */
/**
 * Returns true for errors indicating the specific model is temporarily unavailable,
 * where falling back to a lighter model is a sensible recovery strategy:
 *   529 - overloaded_error (model capacity exceeded)
 *   503 - service_unavailable (model endpoint temporarily down)
 */
function isModelUnavailableError(error: unknown): boolean {
    if (error instanceof APIError) {
        return error.status === 529 || error.status === 503;
    }
    const message = error instanceof Error ? error.message : String(error);
    return (
        message.includes('529') ||
        message.includes('overloaded_error') ||
        message.includes('503') ||
        message.includes('service_unavailable')
    );
}

/**
 * Calls the Anthropic messages API with the given model and returns the text content.
 */
async function callAnthropic(
    anthropic: Anthropic,
    model: string,
    prompt: string,
    systemPrompt: string,
    maxTokens: number,
    temperature: number
): Promise<string> {
    const response = await anthropic.messages.create({
        model,
        max_tokens: maxTokens,
        ...(MODELS_REJECTING_NON_DEFAULT_TEMPERATURE.has(model) ? {} : { temperature }),
        system: systemPrompt,
        messages: [{ role: 'user', content: prompt }]
    });

    return response.content
        .filter(block => block.type === 'text')
        .map(block => block.text)
        .join('');
}

/**
 * Simplified text generation function that directly calls the Anthropic API.
 * Automatically falls back to claude-haiku-4-5 on 529 overloaded errors.
 *
 * @param prompt - The user prompt
 * @param systemPrompt - The system prompt
 * @param options - Optional configuration
 * @returns Generated text response and the model that was actually used
 */
export async function generateText(
    prompt: string,
    systemPrompt: string,
    options: GenerateTextOptions = {}
): Promise<GenerateTextResult> {
    const {
        model = 'claude-sonnet-5',
        maxTokens = 50000,
        temperature = 0.25
    } = options;

    const anthropic = new Anthropic({
        apiKey: process.env.ANTHROPIC_API_KEY,
    });

    try {
        const text = await callAnthropic(anthropic, model, prompt, systemPrompt, maxTokens, temperature);
        return { text, modelUsed: model };
    } catch (primaryError) {
        if (isModelUnavailableError(primaryError) && model !== FALLBACK_MODEL) {
            logger.warn(`Model ${model} is unavailable (529/503), retrying with fallback model ${FALLBACK_MODEL}`, {
                primaryModel: model,
                fallbackModel: FALLBACK_MODEL
            });
            try {
                const text = await callAnthropic(anthropic, FALLBACK_MODEL, prompt, systemPrompt, maxTokens, temperature);
                return { text, modelUsed: FALLBACK_MODEL };
            } catch (fallbackError) {
                const errorMessage = fallbackError instanceof Error ? fallbackError.message : 'Unknown error';
                throw new Error(`Failed to generate text: ${errorMessage}`);
            }
        }
        const errorMessage = primaryError instanceof Error ? primaryError.message : 'Unknown error';
        throw new Error(`Failed to generate text: ${errorMessage}`);
    }
}

/**
 * Remote MCP server connection configuration.
 */

interface GenerateTextWithMcpOptions extends GenerateTextOptions {
    /**
     * Guard to avoid infinite tool-use loops. Defaults to 5.
     */
    maxToolIterations?: number;
    /** Timeout in ms for each Anthropic request. Defaults to 60000. */
    anthropicRequestTimeoutMs?: number;
    /** Timeout in ms for each MCP tool call. Defaults to 15000. */
    toolCallTimeoutMs?: number;
}