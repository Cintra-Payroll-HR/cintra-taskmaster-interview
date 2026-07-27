export interface JiraConfig {
    baseUrl: string;
    email: string;
    apiToken: string;
    project: string;
    isOAuth?: boolean;
}

export interface JiraValidationResult {
    success: boolean;
    missingFields: string[];
    error?: string;
}

export type JiraCustomField = unknown; // Allow any type for custom fields

export interface JiraErrorResponse {
    success: false;
    error: {
        code: string;
        message: string;
        details?: Record<string, unknown>;
    };
}

export interface JiraSuccessResponse<T = unknown> {
    success: true;
    data: T;
}

export type JiraResponse<T = unknown> = JiraSuccessResponse<T> | JiraErrorResponse;

export interface JiraUser {
    accountId: string;
    accountType: string;
    displayName: string;
    emailAddress?: string;
    active: boolean;
    avatarUrls?: {
        '16x16': string;
        '24x24': string;
        '32x32': string;
        '48x48': string;
    };
}

export interface JiraProject {
    id: string;
    key: string;
    name: string;
    projectTypeKey: string;
    simplified: boolean;
    style: string;
    isPrivate: boolean;
    avatarUrls?: {
        '16x16': string;
        '24x24': string;
        '32x32': string;
        '48x48': string;
    };
}

export interface JiraIssueType {
    id: string;
    name: string;
    subtask: boolean;
    hierarchyLevel: number;
    iconUrl: string;
}

export interface JiraPriority {
    id: string;
    name: string;
    iconUrl: string;
}

export interface JiraStatus {
    id: string;
    name: string;
    statusCategory: {
        id: number;
        key: string;
        colorName: string;
        name: string;
    };
}

export interface JiraIssueLink {
    id: string;
    type: {
        id: string;
        name: string;
        inward: string;
        outward: string;
    };
    inwardIssue?: JiraIssue;
    outwardIssue?: JiraIssue;
}

export interface JiraAttachment {
    id: string;
    filename: string;
    author: JiraUser;
    created: string;
    size: number;
    mimeType: string;
    content: string;
    thumbnail?: string;
}

export interface JiraComment {
    id: string;
    author: JiraUser;
    body: ADFDocument; // ADF format
    created: string;
    updated: string;
    visibility?: {
        type: string;
        value: string;
    };
}

export interface JiraTransition {
    id: string;
    name: string;
    to: {
        id: string;
        name: string;
    };
    fields?: Record<string, unknown>;
}

export interface JiraIssue {
    id: string;
    key: string;
    self: string;
    fields: {
        summary: string;
        description?: ADFDocument; // ADF format
        status: JiraStatus;
        priority: JiraPriority;
        issuetype: JiraIssueType;
        project: JiraProject;
        assignee?: JiraUser;
        reporter: JiraUser;
        creator: JiraUser;
        created: string;
        updated: string;
        resolutiondate?: string;
        labels: string[];
        components: Array<{
            id: string;
            name: string;
        }>;
        fixVersions: Array<{
            id: string;
            name: string;
            released: boolean;
            releaseDate?: string;
        }>;
        parent?: JiraIssue;
        subtasks: JiraIssue[];
        issuelinks: JiraIssueLink[];
        attachment: JiraAttachment[];
        comment: {
            comments: JiraComment[];
            total: number;
        };
        customfield_10014?: string; // Epic Link
        customfield_10015?: string; // Epic Name
        customfield_10016?: number; // Story Points
        [key: string]: JiraCustomField; // Allow additional custom fields
    };
    changelog?: {
        histories: Array<{
            id: string;
            author: JiraUser;
            created: string;
            items: Array<{
                field: string;
                fieldtype: string;
                from: string;
                fromString: string;
                to: string;
                toString: string;
            }>;
        }>;
    };
}

export interface JiraSearchResult {
    expand: string;
    startAt: number;
    maxResults: number;
    total: number;
    issues: JiraIssue[];
}

export interface JiraCreateIssueRequest {
    fields: {
        project: {
            key: string;
        };
        summary: string;
        description?: ADFDocument; // ADF format
        issuetype: {
            name: string;
        };
        priority?: {
            name: string;
        };
        assignee?: {
            accountId: string;
        };
        parent?: {
            key: string;
        };
        labels?: string[];
        components?: Array<{
            name: string;
        }>;
        customfield_10014?: string; // Epic Link
        [key: string]: unknown;
    };
}

export interface JiraTicketData {
    title: string;
    description: string;
    details?: string;
    acceptanceCriteria?: string;
    testStrategy?: string;
    priority?: string;
    issueType?: string;
    parentKey?: string;
    labels?: string[];
    assignee?: string;
    jiraKey?: string;
    dependencies?: string[];
    status?: string;
    attachments?: unknown[];
    comments?: unknown[];
    relatedContext?: unknown;
    created?: string;
    updated?: string;
    issueLinks?: unknown[];
    links?: string[];
    siteUrl?: string;
}

export interface TaskMasterTask {
    id: string;
    jiraKey: string;
    title: string;
    description: string;
    status: string;
    priority: string;
    assignee?: string;
    labels: string[];
    dependencies: string[];
    subtasks: TaskMasterTask[];
    parentKey?: string;
    issueType: string;
    created: string;
    updated: string;
    acceptanceCriteria?: string;
    testStrategy?: string;
    testStrategyTdd?: string;
    details?: string;
    implementationDetails?: string;
    attachments?: unknown[];
    comments?: unknown[];
    relatedContext?: unknown;
    relatedTickets?: ContextItem[];
    relationshipSummary?: unknown;
    contextSummary?: unknown;
    siteUrl?: string;
}

export interface ADFNode {
    type: string;
    attrs?: Record<string, unknown>;
    content?: ADFNode[];
    text?: string;
    marks?: Array<{
        type: string;
        attrs?: Record<string, unknown>;
    }>;
}

export interface ADFDocument {
    version: number;
    type: 'doc';
    content: ADFNode[];
}

export interface RelationshipData {
    issueKey: string;
    issue: unknown;
    relationship: string;
    depth: number;
    direction: 'inward' | 'outward' | 'upward' | 'downward';
    linkType?: string;
}

export interface RelationshipGraphMetadata {
    totalRelated: number;
    maxDepthReached: number;
    relationshipTypes: string[];
    circularReferencesDetected: boolean;
}

export interface RelationshipGraphData {
    sourceIssue: string;
    relationships: RelationshipData[];
    metadata: RelationshipGraphMetadata;
}

export interface ContextItem {
    ticket: TaskMasterTask;
    relationship: string;
    relevanceScore?: number;
}

export interface FetchOptions {
    log?: Logger;
    includeComments?: boolean;
    includeContext?: boolean;
    includeImages?: boolean;
    maxRelatedTickets?: number;
    withSubtasks?: boolean;
    fields?: string;
    expand?: string;
    comment_limit?: number;
    properties?: string;
    update_history?: boolean;
    maxTokens?: number;
    jiraConfig?: {
        baseUrl?: string;
        email?: string;
        apiToken?: string;
        project?: string;
    };
}

export interface SearchOptions {
    fields?: string;
    expand?: string;
    maxResults?: number;
    startAt?: number;
    validateQuery?: boolean;
    log?: Logger;
}

export interface CreateOptions {
    log?: Logger;
    validate?: boolean;
    notifyUsers?: boolean;
}

export interface UpdateOptions {
    log?: Logger;
    notifyUsers?: boolean;
    overrideScreenSecurity?: boolean;
    overrideEditableFields?: boolean;
}

export interface TransitionOptions {
    log?: Logger;
    skipRemoteOnlyCondition?: boolean;
}

export interface Logger {
    info(message: string, ...args: unknown[]): void;
    warn(message: string, ...args: unknown[]): void;
    error(message: string, ...args: unknown[]): void;
    debug(message: string, ...args: unknown[]): void;
}