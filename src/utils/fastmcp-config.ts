import { logger } from './logger';

export type FastMCPContext = {
    session?: {
        JIRA_API_URL?: string;
        JIRA_EMAIL?: string;
        JIRA_API_TOKEN?: string;
        JIRA_PROJECT?: string;
        CLOUD_ID?: string;
        [key: string]: unknown;
    };
    [key: string]: unknown;
};

export interface JiraConfig {
    baseUrl: string;
    email: string;
    apiToken: string;
    project: string;
    isOAuth?: boolean;
}

/**
 * Extract Jira configuration from FastMCP context
 * Reads from context.session (populated by authenticate function)
 */
export function getJiraConfigFromContext(context: FastMCPContext): JiraConfig {
    const session = context?.session || {};
    
    const baseUrl = session.JIRA_API_URL || '';
    const isOAuth = baseUrl.includes('api.atlassian.com');
    
    const config: JiraConfig = {
        baseUrl,
        email: session.JIRA_EMAIL || '',
        apiToken: session.JIRA_API_TOKEN || '',
        project: session.JIRA_PROJECT || '',
        isOAuth
    };
    
    if (isOAuth && !config.email) {
        logger.warn('OAuth user email not available for metrics tracking', {
            isOAuth: true,
            hasEmail: false,
            project: config.project || 'NOT_SET'
        });
    } else {
        logger.debug('Jira config loaded', {
            isOAuth,
            hasEmail: !!config.email,
            email: config.email || 'NOT_SET',
            project: config.project || 'NOT_SET'
        });
    }
    
    return config;
}
