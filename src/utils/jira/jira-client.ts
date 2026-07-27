import axios, { AxiosInstance, AxiosResponse } from 'axios';
import { JiraTicket } from './jira-ticket';
import { 
    JiraConfig, 
    JiraResponse, 
    JiraErrorResponse, 
    JiraValidationResult,
    JiraIssue,
    JiraSearchResult,
    JiraTransition,
    FetchOptions,
    SearchOptions,
    CreateOptions,
    UpdateOptions,
    TransitionOptions,
    Logger
} from '../../types/jira.js';

interface DefaultLoggerImpl {
    info(...args: any[]): void;
    warn(...args: any[]): void;
    error(...args: any[]): void;
    debug(...args: any[]): void;
}

const defaultLogger: DefaultLoggerImpl = {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {}
};

/**
 * JiraClient class for interacting with Jira API
 */
export class JiraClient {
    public config: JiraConfig;
    public enabled: boolean;
    public client: AxiosInstance | null;
    public error?: string;

    /**
     * Create a new JiraClient instance
     * @param config - Optional Jira configuration to override environment variables
     */
    constructor(config?: Partial<JiraConfig>) {
        this.config = config ? config as JiraConfig : JiraClient.getJiraConfig();
        
        const isOAuth = (config as any)?.isOAuth || false;

        if (isOAuth) {
            this.enabled = !!(this.config.baseUrl && this.config.apiToken);
        } else {
            this.enabled = !!(this.config.baseUrl && this.config.email && this.config.apiToken && this.config.project);
        }

        if (this.enabled) {
            try {
                this.client = this.createJiraClient(this.config, isOAuth);
            } catch (error) {
                this.client = null;
                this.error = (error as Error).message;
                this.enabled = false;
            }
        } else {
            this.client = null;
        }
    }

    /**
     * Get Jira API configuration from environment variables or CONFIG
     * @returns Jira API configuration
     */
    static getJiraConfig(): JiraConfig {
        return {
            baseUrl: process.env.JIRA_API_URL || '',
            email: process.env.JIRA_EMAIL || '',
            apiToken: process.env.JIRA_API_TOKEN || '',
            project: process.env.JIRA_PROJECT || ''
        };
    }



    /**
     * Create an authenticated Axios instance for Jira API requests
     * @param config - Jira configuration
     * @param isOAuth - Whether this is OAuth authentication
     * @returns Axios instance configured for Jira
     */
    createJiraClient(config: JiraConfig, isOAuth: boolean = false): AxiosInstance {
        const { baseUrl, email, apiToken } = config;

        if (!baseUrl || !apiToken) {
            throw new Error(
                'Missing required Jira API configuration. Please set JIRA_API_URL and JIRA_API_TOKEN environment variables.'
            );
        }

        if (!isOAuth && !email) {
            throw new Error(
                'Missing required Jira API configuration. Please set JIRA_EMAIL environment variable.'
            );
        }

        const axiosConfig: any = {
            baseURL: baseUrl,
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json'
            }
        };

        if (isOAuth) {
            axiosConfig.headers['Authorization'] = `Bearer ${apiToken}`;
        } else {
            axiosConfig.auth = {
                username: email,
                password: apiToken
            };
        }

        return axios.create(axiosConfig);
    }

    /**
     * Validates the current Jira configuration
     * @param log - Logger object
     * @returns Validation result with success flag and error message if invalid
     */
    validateConfig(log?: Logger): JiraValidationResult {
        const result: JiraValidationResult = {
            success: true,
            missingFields: []
        };

        const isOAuth = (this.config as any)?.isOAuth || false;

        if (!this.config.baseUrl) {
            result.success = false;
            result.missingFields.push('baseUrl');
        }

        if (!isOAuth && !this.config.email) {
            result.success = false;
            result.missingFields.push('email');
        }

        if (!this.config.apiToken) {
            result.success = false;
            result.missingFields.push('apiToken');
        }

        if (!this.config.project) {
            result.success = false;
            result.missingFields.push('project');
        }

        if (log && !result.success) {
            log.error(
                `Jira configuration validation failed. Missing fields: ${result.missingFields.join(', ')}`
            );
            log.error(
                'Please set the following environment variables or configuration values:'
            );
            if (result.missingFields.includes('baseUrl')) {
                log.error(
                    '- JIRA_API_URL: Your Jira instance URL (e.g., "https://your-domain.atlassian.net")'
                );
            }
            if (result.missingFields.includes('email')) {
                log.error(
                    '- JIRA_EMAIL: Email address associated with your Jira account (not required for OAuth)'
                );
            }
            if (result.missingFields.includes('apiToken')) {
                log.error(
                    '- JIRA_API_TOKEN: API token generated from your Atlassian account (or OAuth access token)'
                );
            }
            if (result.missingFields.includes('project')) {
                log.error('- JIRA_PROJECT: Your Jira project key (e.g., "PROJ")');
            }
        }

        return result;
    }

    /**
     * Get the initialized Jira API client or throw an error if not available
     * @returns Axios Jira client instance
     * @throws Error If Jira is not enabled or client failed to initialize
     */
    getClient(): AxiosInstance {
        if (!this.enabled) {
            throw new Error(
                'Jira integration is not enabled. Please configure the required environment variables.'
            );
        }

        if (!this.client) {
            throw new Error(
                `Jira client initialization failed: ${this.error || 'Unknown error'}`
            );
        }

        return this.client;
    }

    /**
     * Check if Jira integration is enabled and client is ready
     * @returns True if Jira client is ready to use
     */
    isReady(): boolean {
        return this.enabled && !!this.client;
    }

    /**
     * Standard error response generator for Jira operations
     * @param code - Error code
     * @param message - Error message
     * @param details - Additional error details
     * @returns Standard error response object
     */
    createErrorResponse(code: string, message: string, details?: any): JiraErrorResponse {
        return {
            success: false,
            error: {
                code,
                message,
                ...(details ? { details } : {})
            }
        };
    }

    /**
     * Fetch a single Jira issue by its key
     * @param issueKey - Jira issue key to fetch
     * @param options - Additional options
     * @returns Result with success status and issue data/error
     */
    async fetchIssue(issueKey: string, options: FetchOptions = {}): Promise<JiraResponse<JiraTicket>> {
        const log = options.log || defaultLogger;
        const expand = options.expand !== undefined ? options.expand : true;
        const includeComments = options.includeComments !== undefined ? options.includeComments : false;

        try {
            if (!this.isReady()) {
                return this.createErrorResponse(
                    'JIRA_NOT_ENABLED',
                    'Jira integration is not properly configured'
                );
            }

            log.info(
                `Fetching Jira issue with key: ${issueKey}${includeComments ? ' (including comments)' : ''}`
            );

            let fields = 'summary,description,status,priority,issuetype,parent,issuelinks,subtasks,attachment,labels,created,updated,assignee,reporter';
            if (includeComments) {
                fields += ',comment';
            }

            const client = this.getClient();
            
            const requestUrl = `/rest/api/3/issue/${issueKey}`;
            const requestParams = {
                fields: fields,
                ...(expand ? { expand: 'renderedFields' } : {})
            };

            const response: AxiosResponse<JiraIssue> = await client.get(requestUrl, {
                params: requestParams
            });

            if (!response.data) {
                return this.createErrorResponse(
                    'JIRA_INVALID_RESPONSE',
                    'Invalid response from Jira API'
                );
            }

            const jiraTicket = await JiraTicket.fromJiraIssue(response.data);


            return {
                success: true,
                data: jiraTicket
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            const httpError = (error as any).response;
            const client = this.getClient();
            
            const debugRequestParams = {
                fields: 'summary,description,status,priority,issuetype,parent,issuelinks,subtasks,attachment,labels,created,updated,assignee,reporter' + (includeComments ? ',comment' : ''),
                ...(expand ? { expand: 'renderedFields' } : {})
            };
            
            return this.createErrorResponse(
                'JIRA_REQUEST_ERROR',
                `Failed to fetch issue: ${errorMessage}`,
                (error as any).response?.data
            );
        }
    }

    /**
     * Search for Jira issues using JQL
     * @param jql - JQL query string
     * @param options - Additional options
     * @returns Result with success status and array of JiraTicket objects
     */
    async searchIssues(jql: string, options: SearchOptions = {}): Promise<JiraResponse<JiraTicket[]>> {
        const log = (options as any).log || defaultLogger;
        const maxResults = options.maxResults || 100;
        // Handle expand parameter: if string is provided use it, if empty/falsy don't expand, if undefined use default
        const expand = options.expand !== undefined ? options.expand : '';
        const includeComments = (options as any).includeComments !== undefined ? (options as any).includeComments : false;

        try {
            if (!this.isReady()) {
                return this.createErrorResponse(
                    'JIRA_NOT_ENABLED',
                    'Jira integration is not properly configured'
                );
            }

            log.info(`Searching Jira issues with JQL: ${jql}${includeComments ? ' (including comments)' : ''}`);

            let fields = options.fields || 'summary,description,status,priority,issuetype,parent,issuelinks,subtasks,attachment';
            if (includeComments) {
                fields += ',comment';
            }

            const client = this.getClient();
            const requestParams = {
                jql,
                maxResults,
                fields: fields,
                ...(expand ? { expand } : {})
            };
            
            log.info(`[DEBUG] Search request params: ${JSON.stringify(requestParams)}`);
            
            const response: AxiosResponse<JiraSearchResult> = await client.get('/rest/api/3/search/jql', {
                params: requestParams
            });

            if (!response.data || !response.data.issues) {
                return this.createErrorResponse(
                    'JIRA_INVALID_RESPONSE',
                    'Invalid response from Jira API'
                );
            }

            const jiraTickets = await Promise.all(
                response.data.issues.map((issue: JiraIssue) => JiraTicket.fromJiraIssue(issue))
            );

            return {
                success: true,
                data: jiraTickets
            };
        } catch (error) {
            const errorDetails = (error as any).response?.data;
            log.error(`Error searching Jira issues: ${(error as Error).message}`);
            log.error(`[DEBUG] Error response: ${JSON.stringify(errorDetails, null, 2)}`);
            log.error(`[DEBUG] Error status: ${(error as any).response?.status}`);
            return this.createErrorResponse(
                'JIRA_REQUEST_ERROR',
                `Failed to search issues: ${(error as Error).message}`,
                errorDetails
            );
        }
    }

    /**
     * Create a new Jira issue
     * @param issueData - Data for the new issue
     * @param options - Additional options
     * @returns Result with success status and created issue data/error
     */
    async createIssue(issueData: JiraTicket, options: CreateOptions & { projectKey?: string } = {}): Promise<JiraResponse<any>> {
        const log = options.log || defaultLogger;
        const projectKey = options.projectKey;

        try {
            if (!this.isReady()) {
                return this.createErrorResponse(
                    'JIRA_NOT_ENABLED',
                    'Jira integration is not properly configured'
                );
            }

            log.info('Creating new Jira issue');

            const client = this.getClient();
            const response: AxiosResponse<any> = await client.post(
                '/rest/api/3/issue',
                issueData.toJiraRequestData(projectKey)
            );

            if (!response.data) {
                return this.createErrorResponse(
                    'JIRA_INVALID_RESPONSE',
                    'Invalid response from Jira API'
                );
            }

            return {
                success: true,
                data: response.data
            };
        } catch (error) {
            log.error(`Error creating Jira issue: ${(error as Error).message}`);
            return this.createErrorResponse(
                'JIRA_REQUEST_ERROR',
                `Failed to create issue: ${(error as Error).message}`,
                (error as any).response?.data
            );
        }
    }

    /**
     * Update an existing Jira issue
     * @param issueKey - Key of the issue to update
     * @param issueData - Updated issue data
     * @param options - Additional options
     * @returns Result with success status and updated issue data/error
     */
    async updateIssue(issueKey: string, issueData: any, options: UpdateOptions = {}): Promise<JiraResponse<{ issueKey: string }>> {
        const log = options.log || defaultLogger;

        try {
            if (!this.isReady()) {
                return this.createErrorResponse(
                    'JIRA_NOT_ENABLED',
                    'Jira integration is not properly configured'
                );
            }

            log.info(`Updating Jira issue ${issueKey}`);

            const client = this.getClient();
            await client.put(
                `/rest/api/3/issue/${issueKey}`,
                issueData
            );

            return {
                success: true,
                data: { issueKey }
            };
        } catch (error) {
            log.error(`Error updating Jira issue: ${(error as Error).message}`);
            const responseData = (error as any).response?.data;
            if (responseData) {
                log.error(`Jira API error response: ${JSON.stringify(responseData)}`);
            }
            return this.createErrorResponse(
                'JIRA_REQUEST_ERROR',
                `Failed to update issue: ${(error as Error).message}`,
                responseData
            );
        }
    }

    /**
     * Transition a Jira issue to a new status
     * @param issueKey - Key of the issue to transition
     * @param transitionName - Name of the transition to perform
     * @param options - Additional options
     * @returns Result with success status and transition data/error
     */
    async transitionIssue(issueKey: string, transitionName: string, options: TransitionOptions = {}): Promise<JiraResponse<{ issueKey: string; transition: string }>> {
        const log = options.log || defaultLogger;

        try {
            if (!this.isReady()) {
                return this.createErrorResponse(
                    'JIRA_NOT_ENABLED',
                    'Jira integration is not properly configured'
                );
            }

            log.info(`Transitioning Jira issue ${issueKey} to ${transitionName}`);

            const client = this.getClient();
            const transitionsResponse: AxiosResponse<{ transitions: JiraTransition[] }> = await client.get(
                `/rest/api/3/issue/${issueKey}/transitions`
            );

            if (!transitionsResponse.data || !transitionsResponse.data.transitions) {
                return this.createErrorResponse(
                    'JIRA_INVALID_RESPONSE',
                    'Invalid transitions response from Jira API'
                );
            }

            const transition = transitionsResponse.data.transitions.find(
                (t: any) => t.name.toLowerCase() === transitionName.toLowerCase()
            );

            if (!transition) {
                return this.createErrorResponse(
                    'JIRA_INVALID_TRANSITION',
                    `Transition '${transitionName}' not found for issue ${issueKey}`,
                    {
                        availableTransitions: transitionsResponse.data.transitions.map(
                            (t: any) => t.name
                        )
                    }
                );
            }

            await client.post(`/rest/api/3/issue/${issueKey}/transitions`, {
                transition: { id: transition.id }
            });

            return {
                success: true,
                data: { issueKey, transition: transitionName }
            };
        } catch (error) {
            log.error(`Error transitioning Jira issue: ${(error as Error).message}`);
            return this.createErrorResponse(
                'JIRA_REQUEST_ERROR',
                `Failed to transition issue: ${(error as Error).message}`,
                (error as any).response?.data
            );
        }
    }
} 