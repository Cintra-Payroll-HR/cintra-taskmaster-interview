// import { generateTextService } from '../../../../scripts/modules/ai-services-unified.js';
// import { isSilentMode, log } from '../../../../scripts/modules/utils.js';
import { JiraTicket } from './jira-ticket';
import { JiraClient } from './jira-client';
import { JiraRelationshipResolver } from './jira-relationship-resolver';
import {
	Logger,
	FetchOptions,
} from '../../types/jira';
import { generateText } from '../ai/ai-services';
import type { TaskMasterTask } from '../../types/jira';

/**
 * Ensure task.siteUrl is a browsable Jira URL, not an OAuth API proxy URL.
 * Falls back to the JIRA_API_URL env var when the extracted URL is from api.atlassian.com.
 */
function resolveSiteUrl(task: TaskMasterTask): void {
	if (!task.siteUrl || task.siteUrl.includes('api.atlassian.com')) {
		const envJiraUrl = process.env.JIRA_API_URL;
		if (envJiraUrl && !envJiraUrl.includes('api.atlassian.com')) {
			task.siteUrl = envJiraUrl.replace(/\/+$/, '');
		}
	}
}

/**
 * Fetch a single Jira task details by its key
 * @param {string} taskId - Jira issue key to fetch
 * @param {boolean} [withSubtasks=false] - If true, will fetch subtasks for the parent task
 * @param {Object} log - Logger object
 * @param {Object} [options={}] - Additional options
 * @param {boolean} [options.includeComments=false] - Whether to fetch and include comments
 * @param {boolean} [options.includeContext=false] - Whether to fetch and include related context (PRs, etc.)
 * @param {number} [options.maxRelatedTickets=10] - Maximum number of related tickets for context
 * @returns {Promise<Object>} - Task details in Task Master format with allTasks array and any image attachments as base64
 */
export async function fetchJiraTaskDetails(
	taskId: string,
	withSubtasks: boolean = false,
	log: Logger,
	options: FetchOptions = {}
): Promise<any> {
	try {
		const {
			includeComments = false,
			includeContext = false,
			maxRelatedTickets = 5,
			jiraConfig
		} = options;

		const jiraClient = new JiraClient(jiraConfig);

		if (!jiraClient.isReady()) {
			const validation = jiraClient.validateConfig(log);
			log?.error('Jira client validation failed:', {
				missingFields: validation.missingFields,
				enabled: jiraClient.enabled,
				hasClient: !!jiraClient.client,
				error: jiraClient.error,
				config: {
					hasBaseUrl: !!jiraClient.config.baseUrl,
					hasEmail: !!jiraClient.config.email,
					hasApiToken: !!jiraClient.config.apiToken,
					hasProject: !!jiraClient.config.project
				}
			});
			
			return {
				success: false,
				error: {
					code: 'JIRA_NOT_ENABLED',
					message: 'Jira integration is not properly configured'
				}
			};
		}

		log?.info(
			`Fetching Jira task details for key: ${taskId}${includeComments ? ' (including comments)' : ''}`
		);

	const issueResult = await jiraClient.fetchIssue(taskId, {
		log,
		expand: 'renderedFields',
		includeComments
	});

		if (!issueResult.success) {
			return issueResult; // Return the error response from the client
		}

		let subtasksData = null;
		const issue = issueResult.data;

		if (withSubtasks) {
			try {
				subtasksData = await fetchTasksFromJira(taskId, withSubtasks, log, { includeComments });
			} catch (subtaskError: unknown) {
				const errorMessage = subtaskError instanceof Error ? subtaskError.message : String(subtaskError);
				log?.warn(
					`Could not fetch subtasks for ${taskId}: ${errorMessage}`
				);
				return {
					success: false,
					error: {
						code: 'SUBTASK_FETCH_ERROR',
						message: errorMessage
					}
				};
			}
		}

		const task = issue.toTaskMasterFormat();

		resolveSiteUrl(task);

		if (subtasksData && subtasksData.tasks) {
			task.subtasks = subtasksData.tasks;
		}

		if (includeContext) {
			try {
				await addContextToTask(
					task,
					taskId,
					log,
					jiraConfig
				);
			} catch (contextError: unknown) {
				const errorMessage = contextError instanceof Error ? contextError.message : String(contextError);
				log?.warn(`Failed to add context to task ${taskId}: ${errorMessage}`);
			}
		}

		const allTasks = [task];
		if (subtasksData && subtasksData.tasks) {
			allTasks.push(...subtasksData.tasks);
		}

		const responseData = {
			task: task,
			allTasks: allTasks
		};

		return {
			success: true,
			data: responseData
		};
	} catch (error: unknown) {
		const errorMessage = error instanceof Error ? error.message : String(error);
		log?.error(`Error fetching Jira task details: ${errorMessage}`);

		if (error && typeof error === 'object' && 'response' in error && 
			(error as any).response && (error as any).response.status === 404) {
			return {
				success: false,
				error: {
					code: 'TASK_NOT_FOUND',
					message: `Jira issue with key ${taskId} not found`
				}
			};
		}

		return {
			success: false,
			error: {
				code: 'JIRA_API_ERROR',
				message: errorMessage || 'Error communicating with Jira API'
			}
		};
	}
}

/**
 * Fetch tasks from Jira for a specific parent issue key
 * @param {string} parentKey - Parent Jira issue key, if null will fetch all tasks in the project
 * @param {boolean} [withSubtasks=false] - If true, will fetch subtasks for the parent task
 * @param {Object} log - Logger object
 * @param {Object} [options={}] - Additional options
 * @param {boolean} [options.includeComments=false] - Whether to fetch and include comments
 * @returns {Promise<Object>} - Tasks and statistics in Task Master format
 */
async function fetchTasksFromJira(parentKey: string | null, withSubtasks: boolean = false, log: Logger, options: FetchOptions = {}): Promise<any> {
	try {
		const {
			includeComments = false,
			jiraConfig
		} = options;

		const jiraClient = new JiraClient(jiraConfig);

		if (!jiraClient.isReady()) {
			return {
				success: false,
				error: {
					code: 'JIRA_NOT_ENABLED',
					message: 'Jira integration is not properly configured'
				}
			};
		}

		let jql;
		if (parentKey) {
			jql = `project = "${jiraClient.config.project}" AND parent = "${parentKey}" ORDER BY created ASC`;
			log?.info(
				`Fetching Jira subtasks for parent ${parentKey} with JQL: ${jql}${includeComments ? ' (including comments)' : ''}`
			);
		} else {
			jql = `project = "${jiraClient.config.project}" ORDER BY created ASC`;
			log?.info(`Fetching all Jira tasks with JQL: ${jql}${includeComments ? ' (including comments)' : ''}`);
		}

	const searchResult = await jiraClient.searchIssues(jql, {
		maxResults: 100,
		expand: '',
		log
	});

		if (!searchResult.success) {
			return searchResult; // Return the error response
		}

		const issues = searchResult.data;
		if (issues.length === 0) {
			log?.info(`No issues found with the specified ID(s)`);
			return {
				success: false,
				error: {
					code: 'ISSUES_NOT_FOUND',
					message: `No issues found with the specified ID(s)`
				}
			};
		}

		const tasks = await Promise.all(
			searchResult.data.map(async (jiraTicket) => {
				const task = jiraTicket.toTaskMasterFormat();
				resolveSiteUrl(task);

				if (withSubtasks && jiraTicket.jiraKey) {
					log?.info(`Fetching subtasks for ${jiraTicket.jiraKey}`);
					try {
						const subtasksResult = await fetchTasksFromJira(
							jiraTicket.jiraKey,
							false,
							log,
							options
						);
						if (subtasksResult && subtasksResult.tasks) {
							task.subtasks = subtasksResult.tasks;
							log?.info(
								`Added ${task.subtasks.length} subtasks to ${jiraTicket.jiraKey}`
							);
						}
					} catch (subtaskError: unknown) {
						const errorMessage = subtaskError instanceof Error ? subtaskError.message : String(subtaskError);
						log?.warn(
							`Error fetching subtasks for ${jiraTicket.jiraKey}: ${errorMessage}`
						);
					}
				}

				return task;
			})
		);

		const totalTasks = tasks.length;
		const completedTasks = tasks.filter(
			(t) => t.status === 'done' || t.status === 'completed'
		).length;
		const inProgressCount = tasks.filter(
			(t) => t.status === 'in-progress'
		).length;
		const pendingCount = tasks.filter((t) => t.status === 'pending').length;
		const blockedCount = tasks.filter((t) => t.status === 'blocked').length;
		const deferredCount = tasks.filter((t) => t.status === 'deferred').length;
		const cancelledCount = tasks.filter((t) => t.status === 'cancelled').length;
		const completionPercentage =
			totalTasks > 0 ? (completedTasks / totalTasks) * 100 : 0;

		let subtaskStats = {
			total: 0,
			completed: 0,
			inProgress: 0,
			pending: 0,
			blocked: 0,
			deferred: 0,
			cancelled: 0,
			completionPercentage: 0
		};

		if (withSubtasks) {
			const allSubtasks = tasks.flatMap((task) => task.subtasks || []);
			subtaskStats.total = allSubtasks.length;
			subtaskStats.completed = allSubtasks.filter(
				(t) => t.status === 'done' || t.status === 'completed'
			).length;
			subtaskStats.inProgress = allSubtasks.filter(
				(t) => t.status === 'in-progress'
			).length;
			subtaskStats.pending = allSubtasks.filter(
				(t) => t.status === 'pending'
			).length;
			subtaskStats.blocked = allSubtasks.filter(
				(t) => t.status === 'blocked'
			).length;
			subtaskStats.deferred = allSubtasks.filter(
				(t) => t.status === 'deferred'
			).length;
			subtaskStats.cancelled = allSubtasks.filter(
				(t) => t.status === 'cancelled'
			).length;
			subtaskStats.completionPercentage =
				subtaskStats.total > 0
					? (subtaskStats.completed / subtaskStats.total) * 100
					: 0;
		}

		return {
			success: true,
			tasks,
			filter: 'all',
			stats: {
				total: totalTasks,
				completed: completedTasks,
				inProgress: inProgressCount,
				pending: pendingCount,
				blocked: blockedCount,
				deferred: deferredCount,
				cancelled: cancelledCount,
				completionPercentage,
				subtasks: subtaskStats
			},
			source: 'jira',
			parentKey: parentKey || 'all'
		};
	} catch (error: unknown) {
		const errorMessage = error instanceof Error ? error.message : String(error);
		log?.error(`Error fetching tasks from Jira: ${errorMessage}`);
		throw error;
	}
}

/**
 * Create a Jira issue using the JiraTicket class
 * @param {JiraTicket} jiraTicket - JiraTicket instance with all the data
 * @param {Object} options - Options object containing jiraConfig, log, and optional projectKey
 * @returns {Promise<Object>} Result object with success status and data/error
 */
export async function createJiraIssue(jiraTicket: any, options: FetchOptions & { projectKey?: string } = {}): Promise<any> {
	const { jiraConfig, log, projectKey } = options;

	try {

		const jiraClient = new JiraClient(jiraConfig);

		if (!jiraClient.isReady()) {
			return {
				success: false,
				error: {
					code: 'JIRA_NOT_ENABLED',
					message: 'Jira integration is not properly configured'
				}
			};
		}

		if (!jiraTicket.issueType) {
			return {
				success: false,
				error: {
					code: 'MISSING_PARAMETER',
					message: 'Issue type is required'
				}
			};
		}

		if (!jiraTicket.title) {
			return {
				success: false,
				error: {
					code: 'MISSING_PARAMETER',
					message: 'Summary/title is required'
				}
			};
		}

		if (!projectKey) {
			return {
				success: false,
				error: {
					code: 'MISSING_PROJECT_KEY',
					message: 'Project key is required but not provided. Please specify the projectKey parameter (e.g., "JAR", "PROJ").',
					field: 'projectKey',
					suggestion: 'Add the projectKey parameter to your request with a valid Jira project key'
				}
			};
		}

		try {
			const client = jiraClient.getClient();
			await client.get(`/rest/api/3/project/${projectKey}`);
			log?.info(`✓ Project key ${projectKey} validated`);
		} catch (projectError: unknown) {
			const isAxiosError = projectError && typeof projectError === 'object' && 'response' in projectError;
			const status = isAxiosError ? (projectError as any).response?.status : null;
			
			let errorMessage = `Project key '${projectKey}' is not valid or accessible`;
			let suggestion = 'Please verify the project key exists and you have access to it';
			
			if (status === 404) {
				errorMessage = `Project '${projectKey}' does not exist or you don't have access to it`;
				suggestion = 'Check the project key spelling and ensure you have permission to access this project';
			} else if (status === 403) {
				errorMessage = `You don't have permission to access project '${projectKey}'`;
				suggestion = 'Contact your Jira administrator to get access to this project';
			}
			
			return {
				success: false,
				error: {
					code: 'INVALID_PROJECT_KEY',
					message: errorMessage,
					field: 'projectKey',
					value: projectKey,
					suggestion: suggestion
				}
			};
		}

		if (jiraTicket.parentKey) {
			try {
				const client = jiraClient.getClient();
				await client.get(`/rest/api/3/issue/${jiraTicket.parentKey}`);
				log?.info(`✓ Parent key ${jiraTicket.parentKey} validated`);
			} catch (parentError: unknown) {
				const isAxiosError = parentError && typeof parentError === 'object' && 'response' in parentError;
				const errorMessage = (isAxiosError && (parentError as any).response?.status === 404)
					? `Parent issue '${jiraTicket.parentKey}' does not exist or is not accessible`
					: `Failed to validate parent issue '${jiraTicket.parentKey}': ${parentError instanceof Error ? parentError.message : String(parentError)}`;
				
				return {
					success: false,
					error: {
						code: 'INVALID_PARENT_KEY',
						message: errorMessage,
						field: 'parentKey',
						value: jiraTicket.parentKey,
						suggestion: 'Please verify the parent issue key exists and you have access to it'
					}
				};
			}
		}

		if (jiraTicket.issueType === 'Subtask' && !jiraTicket.parentKey) {
			return {
				success: false,
				error: {
					code: 'MISSING_PARAMETER',
					message: 'Parent issue key is required for Subtask creation',
					field: 'parentKey',
					suggestion: 'Provide a valid parent issue key when creating subtasks'
				}
			};
		}

		const requestPayload = jiraTicket.toJiraRequestData(projectKey);

		log?.info(`Creating ${jiraTicket.issueType} with fields: ${Object.keys(requestPayload.fields).join(', ')}`);
		
		if (jiraTicket.issueType === 'Subtask') {
			log?.info(`Creating Jira subtask under parent ${jiraTicket.parentKey}`);
		} else {
			log?.info(`Creating Jira ${jiraTicket.issueType.toLowerCase()}`);
			if (jiraTicket.parentKey) {
				log?.info(`... linked to parent/epic ${jiraTicket.parentKey}`);
			}
		}

		try {
			const client = jiraClient.getClient();
			const response = await client.post(
				'/rest/api/3/issue',
				requestPayload
			);

			return {
				success: true,
				data: {
					key: response.data.key,
					id: response.data.id,
					self: response.data.self
				}
			};
		} catch (requestError: any) {
			const errorResponse = requestError.response?.data;
			const specificErrors = errorResponse?.errors || {};
			const errorMessages = errorResponse?.errorMessages || [];

			const fieldErrors = [];
			
			if (specificErrors.project) {
				fieldErrors.push({
					field: 'project',
					error: specificErrors.project,
					suggestion: 'The project key may not be valid or you may not have permission to create issues in this project. Check the project key and your permissions.'
				});
			}
			
			if (specificErrors.priority) {
				fieldErrors.push({
					field: 'priority',
					error: specificErrors.priority,
					suggestion: 'The priority field may not be available on your Jira screen configuration. Try without priority or contact your Jira admin.'
				});
			}
			
			if (specificErrors.parent) {
				fieldErrors.push({
					field: 'parent',
					error: specificErrors.parent,
					suggestion: `Parent issue '${jiraTicket.parentKey}' was not found. Verify the issue key exists and you have access to it.`
				});
			}
			
			if (specificErrors.issuetype) {
				fieldErrors.push({
					field: 'issueType',
					error: specificErrors.issuetype,
					suggestion: `Issue type '${jiraTicket.issueType}' may not be valid for this project. Check available issue types in your Jira project.`
				});
			}
			
			if (specificErrors.assignee) {
				fieldErrors.push({
					field: 'assignee',
					error: specificErrors.assignee,
					suggestion: `Assignee '${jiraTicket.assignee}' may not be valid. Use account ID or verify the user exists.`
				});
			}
			
			if (specificErrors.description) {
				fieldErrors.push({
					field: 'description',
					error: specificErrors.description,
					suggestion: 'There may be an issue with the markdown formatting or ADF conversion. Try simplifying the description content.'
				});
			}

            const priorityErrorMessages = [
                "Field 'priority' cannot be set. It is not on the appropriate screen, or unknown.",
                "Specify the Priority (name) in the string format",
                'priority',
            ];
            const isPriorityError = Boolean(
                specificErrors.priority &&
                priorityErrorMessages.some(msg => String(specificErrors.priority).includes(msg))
            );

            if (isPriorityError && jiraTicket.priority) {
				log?.warn(`Priority field error detected: ${specificErrors.priority}`);
				log?.info('Retrying issue creation without priority field...');

				const retryPayload = { ...requestPayload };
				if (retryPayload.fields.priority) {
					delete retryPayload.fields.priority;
				}

				try {
					const client = jiraClient.getClient();
					const retryResponse = await client.post(
						'/rest/api/3/issue',
						retryPayload
					);

					return {
						success: true,
						data: {
							key: retryResponse.data.key,
							id: retryResponse.data.id,
							self: retryResponse.data.self,
							note: 'Created without priority field due to screen configuration'
						}
					};
				} catch (retryError: any) {
					log?.error(`Error creating Jira issue on retry: ${retryError.message}`);
					throw retryError;
				}
			}

			throw requestError;
		}
	} catch (error: any) {
		const issueTypeDisplay =
			jiraTicket.issueType === 'Subtask'
				? 'subtask'
				: jiraTicket.issueType.toLowerCase();
		log?.error(`Error creating Jira ${issueTypeDisplay}: ${error.message}`);

		const errorResponse = error.response?.data;
		const specificErrors = errorResponse?.errors || {};
		const errorMessages = errorResponse?.errorMessages || [];

		const fieldErrors: any[] = [];
		Object.entries(specificErrors).forEach(([field, message]) => {
			fieldErrors.push({
				field,
				error: message,
				suggestion: getFieldErrorSuggestion(field, String(message), jiraTicket)
			});
		});

		let enhancedMessage = error.response?.data?.errorMessages?.join(', ') || error.message;
		
		if (fieldErrors.length > 0) {
			const fieldErrorDetails = fieldErrors.map(fe => 
				`Field '${fe.field}': ${fe.error}`
			).join('\n- ');
			
			enhancedMessage = `Jira API validation failed (${error.response?.status || 'Unknown'})\n- ${fieldErrorDetails}`;
		}

			const debugProjectKey = projectKey;
			const errorDetails = {
				message: error.message,
				name: error.name,
				status: error.response?.status,
				statusText: error.response?.statusText,
				data: error.response?.data || {},
				errorMessages: errorMessages,
				errors: specificErrors,
				fieldErrors: fieldErrors,
				requestPayload: jiraTicket.toJiraRequestData(debugProjectKey), // Include request payload for debugging
				headers: error.response?.headers
					? Object.keys(error.response.headers)
					: [],
				config: error.config
					? {
							url: error.config.url,
							method: error.config.method,
							baseURL: error.config.baseURL,
							headers: Object.keys(error.config.headers || {})
						}
					: {},
				isAxiosError: error.isAxiosError || false,
				code: error.code || 'NO_CODE'
			};

		return {
			success: false,
			error: {
				code: error.response?.status || error.code || 'JIRA_API_ERROR',
				message: enhancedMessage,
				details: errorDetails,
				fieldErrors: fieldErrors,
				displayMessage: enhancedMessage,
				suggestions: fieldErrors.map(fe => fe.suggestion).filter(Boolean)
			}
		};
	}
}

/**
 * Get field-specific error suggestions
 * @param {string} field - The field that caused the error
 * @param {string} message - The error message from Jira
 * @param {JiraTicket} jiraTicket - The ticket data for context
 * @returns {string} Helpful suggestion for the user
 */
function getFieldErrorSuggestion(field: string, message: string, jiraTicket: any): string {
	switch (field) {
		case 'project':
			return 'The project key may not be valid or you may not have permission to create issues in this project. Check the project key and your permissions.';
		case 'priority':
			return 'The priority field may not be available on your Jira screen configuration. Try without priority or contact your Jira admin.';
		case 'parent':
			return `Parent issue '${jiraTicket.parentKey}' was not found. Verify the issue key exists and you have access to it.`;
		case 'issuetype':
			return `Issue type '${jiraTicket.issueType}' may not be valid for this project. Check available issue types in your Jira project.`;
		case 'assignee':
			return `Assignee '${jiraTicket.assignee}' may not be valid. Use account ID or verify the user exists.`;
		case 'description':
			return 'There may be an issue with the markdown formatting or ADF conversion. Try simplifying the description content.';
		case 'labels':
			return 'One or more labels may not be valid. Check if labels are enabled in your project and use valid label names.';
		case 'project':
			return 'Project configuration issue. Verify your Jira project key is correct in the environment settings.';
		default:
			return `Field '${field}' validation failed: ${message}. Check the field value and project configuration.`;
	}
}

/**
 * Set the status of a Jira task
 * @param {string} taskId - Jira issue key to update (e.g., "PROJ-123")
 * @param {string} newStatus - New status to set
 * @param {Object} options - Additional options (mcpLog for MCP mode)
 * @returns {Promise<Object>} Result object with success status and data/error
 */
export async function setJiraTaskStatus(taskId: string, newStatus: string, options: FetchOptions = {}): Promise<any> {
	try {
		const { jiraConfig, log } = options;

		log?.info(`Updating Jira task ${taskId} status to: ${newStatus}`);

		// Check if Jira is enabled using the JiraClient
		const jiraClient = new JiraClient(jiraConfig);

		if (!jiraClient.isReady()) {
			return {
				success: false,
				error: {
					code: 'JIRA_NOT_ENABLED',
					message: 'Jira integration is not properly configured'
				}
			};
		}

		// Handle multiple task IDs (comma-separated)
		const taskIds = taskId.split(',').map((id) => id.trim());
		const updatedTasks = [];

		// Update each task
		for (const id of taskIds) {
			log?.info(`Updating status for Jira issue ${id} to "${newStatus}"...`);

			try {
				// Use the JiraClient's transitionIssue method
				const transitionResult = await jiraClient.transitionIssue(
					id,
					newStatus,
					{ log }
				);

				if (!transitionResult.success) {
					throw new Error(
						transitionResult.error?.message || 'Transition failed'
					);
				}

				log?.info(
					`Successfully updated Jira issue ${id} status to "${newStatus}"`
				);
				updatedTasks.push(id);
					} catch (error: unknown) {
			const errorMessage = error instanceof Error ? error.message : String(error);
			log?.error(`Error updating status for issue ${id}: ${errorMessage}`);
			throw new Error(`Failed to update Jira issue ${id}: ${errorMessage}`);
			}
		}

		// Return success value for programmatic use
		return {
			success: true,
			data: {
				updatedTasks: updatedTasks.map((id) => ({
					id,
					status: newStatus
				}))
			}
		};
	} catch (error: unknown) {
		// Log the error
		const errorMessage = error instanceof Error ? error.message : String(error);
		const fullErrorMessage = `Error setting Jira task status: ${errorMessage}`;

		if (options.log) {
			options.log?.error(fullErrorMessage);
		}
		// Don't use console.error in MCP mode as it breaks the JSON protocol

		// In MCP mode, return error object
		return {
			success: false,
			error: {
				code: 'JIRA_STATUS_UPDATE_ERROR',
				message: errorMessage
			}
		};
	}
}

/**
 * Find the next pending task based on dependencies from Jira
 * @param {string} [parentKey] - Optional parent/epic key to filter tasks
 * @param {Object} log - Logger object
 * @param {Object} options - Options object
 * @param {string} [options.projectKey] - Optional project key to filter tasks (defaults to config project)
 * @param {string} [options.assigneeEmail] - Optional assignee email to filter tasks assigned to specific user
 * @returns {Promise<Object>} The next task to work on and all retrieved tasks
 */
export async function findNextJiraTask(
	parentKey: string,
	log: Logger,
	options: FetchOptions & { projectKey?: string; assigneeEmail?: string } = {}
): Promise<any> {
	try {
		const { jiraConfig, projectKey, assigneeEmail } = options;

		// Check if Jira is enabled using the JiraClient
		const jiraClient = new JiraClient(jiraConfig);

		if (!jiraClient.isReady()) {
			return {
				success: false,
				error: {
					code: 'JIRA_NOT_ENABLED',
					message: 'Jira integration is not properly configured'
				}
			};
		}

		// Use provided project key or default to config project
		const targetProject = projectKey;

		// Array to store all tasks retrieved from Jira
		let allTasks = [];

		if (parentKey) {
			log?.info(`Finding next task for parent/epic: ${parentKey}${targetProject ? ` in project ${targetProject}` : ''}${assigneeEmail ? ` assigned to ${assigneeEmail}` : ''}`);
		} else {
			log?.info(`Finding next task from all workable tasks${targetProject ? ` in project ${targetProject}` : ''}${assigneeEmail ? ` assigned to ${assigneeEmail}` : ''}`);
		}

		// Always use custom JQL query to ensure proper filtering (including epic exclusion)
		// Build custom JQL query with filters
		let jqlParts = [];
		
		// Add project filter
		if (targetProject) {
			jqlParts.push(`project = "${targetProject}"`);
		}
		
		// Add assignee filter if provided
		if (assigneeEmail) {
			jqlParts.push(`assignee = "${assigneeEmail}"`);
		}
		
		// Add parent filter if provided
		if (parentKey) {
			jqlParts.push(`parent = "${parentKey}"`);
		}
		
		// Always exclude epics from next task suggestions - epics are containers, not workable tasks
		jqlParts.push(`issuetype != "Epic"`);
		
		// Build final JQL
		const jql = jqlParts.join(' AND ') + ' ORDER BY created ASC';
		
		log?.info(`Using JQL query: ${jql}`);
		
	// Use the searchIssues method to get filtered results
	const searchResult = await jiraClient.searchIssues(jql, {
		maxResults: 100,
		expand: '',
		log
	});

		if (!searchResult.success) {
			return searchResult;
		}

		// Convert JiraTicket objects to Task Master format
		allTasks = await Promise.all(
			searchResult.data.map(async (jiraTicket) => {
				const task = jiraTicket.toTaskMasterFormat();
				resolveSiteUrl(task);
				return task;
			})
		);

		log?.info(
			`Found ${allTasks.length} tasks ${parentKey ? `for parent ${parentKey}` : 'in total'}`
		);

		if (allTasks.length === 0) {
			log?.info('No tasks found');
			return {
				success: true,
				data: {
					nextTask: null
				}
			};
		}

		// Get all completed task IDs
		const completedTaskIds = new Set(
			allTasks
				.filter((t: any) => t.status === 'done' || t.status === 'completed')
				.map((t: any) => t.id)
		);

		// Filter for tasks that are ready to be worked on or currently being worked on
		const eligibleTasks = allTasks.filter(
			(task: any) => {
				// Include tasks that are available to work on (pending, to-do) or currently being worked on (in-progress)
				// Exclude in-review tasks as they're waiting for review feedback
				const isWorkableStatus = ['pending', 'to-do', 'in-progress'].includes(task.status);
				
				// Exclude epics - they are containers for tasks, not workable tasks themselves
				const isNotEpic = task.issueType !== 'Epic';
				
				// Filter by assignee if provided
				const assigneeMatches = !assigneeEmail || task.assignee === assigneeEmail;
				
				return isWorkableStatus && isNotEpic && assigneeMatches && (
					!task.dependencies || // No dependencies, or
					task.dependencies.length === 0 || // Empty dependencies array, or
					task.dependencies.every((depId: any) => completedTaskIds.has(depId)) // All dependencies completed
				);
			}
		);

		if (eligibleTasks.length === 0) {
			const filterInfo = assigneeEmail ? ` assigned to ${assigneeEmail}` : '';
			log?.info(
				`No eligible tasks found${filterInfo} - all tasks are either completed, blocked, in review, epics, or have unsatisfied dependencies`
			);
			return {
				success: true,
				data: {
					nextTask: null
				}
			};
		}

		// Sort eligible tasks by:
		// 1. Status (in-progress first, then pending/to-do)
		// 2. Priority (high > medium > low)
		// 3. Dependencies count (fewer dependencies first)
		// 4. ID (lower ID first)
		const priorityValues = { high: 3, medium: 2, low: 1 };
		const statusValues = { 'in-progress': 3, 'pending': 2, 'to-do': 1 };

		const nextTask = eligibleTasks.sort((a: any, b: any) => {
			// Sort by status first - prioritize in-progress tasks
			const statusA = statusValues[a.status as keyof typeof statusValues] || 1;
			const statusB = statusValues[b.status as keyof typeof statusValues] || 1;

			if (statusB !== statusA) {
				return statusB - statusA; // Higher status value first (in-progress > pending > to-do)
			}

			// If status is the same, sort by priority
			const priorityA = priorityValues[a.priority as keyof typeof priorityValues || 'medium'] || 2;
			const priorityB = priorityValues[b.priority as keyof typeof priorityValues || 'medium'] || 2;

			if (priorityB !== priorityA) {
				return priorityB - priorityA; // Higher priority first
			}

			// If priority is the same, sort by dependency count
			const depCountA = a.dependencies ? a.dependencies.length : 0;
			const depCountB = b.dependencies ? b.dependencies.length : 0;
			if (depCountA !== depCountB) {
				return depCountA - depCountB; // Fewer dependencies first
			}

			// If dependency count is the same, sort by ID (using string comparison since Jira IDs are like "PROJ-123")
			return a.id.localeCompare(b.id, undefined, { numeric: true });
		})[0]; // Return the first (highest priority) task

		// Get full details for the next task
		const nextTaskDetails = await fetchJiraTaskDetails(nextTask.id, true, log);

		// Log the found next task
		log?.info(
			`Found next task: ${nextTask.id} - ${nextTask.title} (${nextTask.priority} priority)`
		);

		return {
			success: true,
			data: {
				nextTask: nextTaskDetails.success ? nextTaskDetails.data.task : nextTask
			}
		};
	} catch (error: unknown) {
		const errorMessage = error instanceof Error ? error.message : String(error);
		log?.error(`Error finding next Jira task: ${errorMessage}`);
		return {
			success: false,
			error: {
				code: 'JIRA_API_ERROR',
				message: errorMessage
			}
		};
	}
}

/**
 * Expands a Jira task into multiple subtasks using AI
 * @param {string} taskId - The Jira issue key to expand
 * @param {number} [numSubtasks] - Number of subtasks to generate (default based on env var)
 * @param {boolean} [useResearch=false] - Enable Perplexity AI for research-backed subtask generation
 * @param {string} [additionalContext=''] - Additional context to guide subtask generation
 * @param {Object} options - Options object containing session and logging info
 * @param {Object} [options.jiraConfig] - Jira configuration for the session
 * @param {Object} [options.log] - Logger object for MCP mode
 * @param {boolean} [options.force=false] - Force regeneration of subtasks
 * @returns {Promise<{success: boolean, data: Object, error: Object}>} Result of the expansion
 */
export async function expandJiraTask(
	taskId: string,
	numSubtasks?: number,
	useResearch: boolean = false,
	additionalContext: string = '',
	options: FetchOptions & { force?: boolean } = {}
): Promise<any> {
	// Destructure options object
	const { jiraConfig, log, force = false } = options;

	try {
		log?.info(`Expanding task ${taskId}`);

		// Get task details
		const taskDetails = await fetchJiraTaskDetails(taskId, true, log!, { jiraConfig });
		if (!taskDetails.success) {
			throw new Error(
				`Failed to fetch Jira task: ${taskDetails.error?.message || 'Unknown error'}`
			);
		}

		const task = taskDetails.data.task;

		// Check if the task already has subtasks and force isn't enabled
		const hasExistingSubtasks = task.subtasks && task.subtasks.length > 0;
		if (hasExistingSubtasks && !force) {
			log?.info(`Task ${taskId} already has ${task.subtasks.length} subtasks`);
			return {
				success: true,
				data: {
					message: `Task ${taskId} already has subtasks. Expansion skipped.`,
					task,
					subtasksCount: task.subtasks.length,
					subtasks: task.subtasks
				}
			};
		}

		// Calculate the number of subtasks to generate
		const defaultSubtasksCount = parseInt(
			process.env.DEFAULT_SUBTASKS || '3',
			10
		);
		const subtasksToGenerate = numSubtasks || defaultSubtasksCount;

		log?.info(`Generating ${subtasksToGenerate} subtasks for Jira task ${taskId}`);

		// Generate subtasks with the AI service
		const generatedSubtasks = await generateSubtasks(
			task,
			subtasksToGenerate,
			useResearch,
			additionalContext,
			{ log }
		);

		if (!generatedSubtasks || !Array.isArray(generatedSubtasks)) {
			throw new Error('Failed to generate subtasks with AI');
		}

		log?.info(
			`Successfully generated ${generatedSubtasks.length} subtasks. Creating in Jira...`
		);

		// Create each subtask in Jira
		const createdSubtasks = [];
		const issueKeyMap = new Map(); // Map subtask ID to Jira issue key for dependency linking

		// Extract project from parent task ID (e.g., "JAR-123" -> "JAR")
		const projectKey = taskId.split('-')[0];

		for (let i = 0; i < generatedSubtasks.length; i++) {
			const subtask = generatedSubtasks[i];

			try {
				// Create a JiraTicket instance for the subtask
				const jiraTicket = new JiraTicket({
					title: subtask.title,
					description: subtask.description || '',
					details: subtask.details || '',
					acceptanceCriteria: subtask.acceptanceCriteria || '',
					testStrategy: subtask.testStrategy || '',
					priority: subtask.priority || task.priority,
					issueType: 'Subtask',
					parentKey: taskId
				});

				// Create the subtask in Jira
				log?.info(
					`Creating subtask ${i + 1}/${generatedSubtasks.length}: ${subtask.title}`
				);
				const createResult = await createJiraIssue(jiraTicket, { jiraConfig, log, projectKey });

				if (createResult.success) {
					const jiraKey = createResult.data.key;
					createdSubtasks.push({
						...subtask,
						id: jiraKey,
						jiraKey: jiraKey
					});
					// Store the mapping from subtask.id to Jira issue key for dependency linking
					issueKeyMap.set(subtask.id, jiraKey);
					log?.info(`Successfully created subtask: ${jiraKey}`);
				} else {
					log?.warn(
						`Failed to create subtask: ${createResult.error?.message || 'Unknown error'}`
					);
				}
			} catch (error: any) {
				log?.error(`Error creating subtask: ${error.message}`);
				// Continue with the next subtask even if this one fails
			}
		}

		// Add dependency links between subtasks
		log?.info(`Setting up dependencies between subtasks...`);
		const jiraClient = new JiraClient(jiraConfig);
		const client = jiraClient.getClient();
		const dependencyLinks = [];

		// Process each subtask with dependencies
		for (const subtask of generatedSubtasks) {
			if (
				subtask.dependencies &&
				Array.isArray(subtask.dependencies) &&
				subtask.dependencies.length > 0
			) {
				const dependentIssueKey = issueKeyMap.get(subtask.id);

				if (dependentIssueKey) {
					for (const dependencyId of subtask.dependencies) {
						// Skip dependency on "0" which is often used as a placeholder
						if (dependencyId === 0) continue;

						const dependencyKey = issueKeyMap.get(dependencyId);

						if (dependencyKey) {
							log?.info(
								`Linking issue ${dependentIssueKey} to depend on ${dependencyKey}`
							);

							try {
								// Create issue link using Jira REST API
								// "Blocks" link type means the dependency blocks the dependent issue
								const linkPayload = {
									type: {
										name: 'Blocks' // Common link type - this issue blocks the dependent issue
									},
									inwardIssue: {
										key: dependencyKey
									},
									outwardIssue: {
										key: dependentIssueKey
									}
								};

								await client.post('/rest/api/3/issueLink', linkPayload);

								dependencyLinks.push({
									from: dependentIssueKey,
									to: dependencyKey
								});

								log?.info(
									`Created dependency link from ${dependentIssueKey} to ${dependencyKey}`
								);
							} catch (error: any) {
								log?.error(
									`Error creating dependency link from ${dependentIssueKey} to ${dependencyKey}: ${error.message}`
								);
							}
						} else {
							log?.warn(
								`Dependency subtask ID ${dependencyId} not found in created issues`
							);
						}
					}
				}
			}
		}

		// Return the results
		return {
			success: true,
			data: {
				message: `Created ${createdSubtasks.length} subtasks for Jira task ${taskId} with ${dependencyLinks.length} dependency links`,
				taskId,
				subtasksCount: createdSubtasks.length,
				subtasks: createdSubtasks,
				dependencyLinks
			}
		};
	} catch (error: any) {
		log?.error(`Error in expandJiraTask: ${error.message}`);
		return {
			success: false,
			error: {
				code: 'EXPAND_JIRA_TASK_ERROR',
				message: error.message
			}
		};
	}
}

/**
 * Removes a Jira subtask
 * @param {string} subtaskId - Jira subtask issue key to remove (e.g., "PROJ-123")
 * @param {boolean} [convert=false] - Whether to convert the subtask to a standalone task instead of deleting
 * @param {Object} log - Logger object
 * @returns {Promise<Object>} - Result with success status and data/error
 */
async function removeJiraSubtask(subtaskId: string, convert: boolean = false, log: Logger, options: FetchOptions = {}): Promise<any> {
	try {
		// Check if Jira is enabled using the JiraClient
		const jiraClient = new JiraClient(options.jiraConfig);

		if (!jiraClient.isReady()) {
			return {
				success: false,
				error: {
					code: 'JIRA_NOT_ENABLED',
					message: 'Jira integration is not properly configured'
				}
			};
		}

		log?.info(`Removing Jira subtask ${subtaskId} (convert: ${convert})`);

		// First, fetch the subtask to verify it exists and is actually a subtask
		const subtaskResult = await jiraClient.fetchIssue(subtaskId, { log });

		if (!subtaskResult.success) {
			return {
				success: false,
				error: {
					code: 'SUBTASK_NOT_FOUND',
					message: `Could not find subtask with key ${subtaskId}: ${subtaskResult.error?.message || 'Unknown error'}`
				}
			};
		}

		const subtask = subtaskResult.data;

		// Verify it's a subtask
		if (subtask.issueType !== 'Subtask') {
			return {
				success: false,
				error: {
					code: 'NOT_A_SUBTASK',
					message: `Issue ${subtaskId} is not a subtask (type: ${subtask.issueType})`
				}
			};
		}

		// Get the parent key
		const parentKey = subtask.parentKey;
		if (!parentKey) {
			log?.warn(`Subtask ${subtaskId} does not have a parent reference`);
		}

		// Handle conversion to standalone task
		if (convert) {
			log?.info(`Converting subtask ${subtaskId} to standalone task...`);

			try {
				// If the subtask has a parent, fetch the parent to get its epic link (if any)
				let epicKey = null;
				if (parentKey) {
					log?.info(
						`Fetching parent task ${parentKey} to check for epic relationship...`
					);
					const parentResult = await jiraClient.fetchIssue(parentKey, { log });

					if (parentResult.success) {
						const parent = parentResult.data;

						// Check if parent has an epic link by looking at issue links
						if (parent.parentKey) {
							log?.info(
								`Parent task has ${parent.dependencies.length} dependencies/links`
							);
							epicKey = parent.parentKey;
							log?.info(`Found potential epic relationship: ${epicKey}`);
						}
					} else {
						log?.warn(
							`Could not fetch parent task: ${parentResult.error?.message || 'Unknown error'}`
						);
					}
				}

				// Create a new JiraTicket for the standalone task
				const taskTicket = new JiraTicket({
					title: subtask.title,
					description: subtask.description,
					details: subtask.details,
					acceptanceCriteria: subtask.acceptanceCriteria,
					testStrategy: subtask.testStrategy,
					priority: subtask.priority,
					issueType: 'Task', // Convert to regular Task
					labels: subtask.labels || [],
					parentKey: epicKey || undefined
				});

				// Extract project from subtask ID (e.g., "JAR-123" -> "JAR")
				const projectKey = subtaskId.split('-')[0];

				// Use the JiraClient's createIssue method instead of direct API call
				const createResult = await jiraClient.createIssue(taskTicket, { log, projectKey });

				if (!createResult.success) {
					return createResult;
				}

				const newTaskKey = createResult.data.key;
				log?.info(`Created new task ${newTaskKey} from subtask ${subtaskId}`);

				// After successful creation, get a client for direct API calls if needed
				const client = jiraClient.getClient();

				// Delete the original subtask
				await client.delete(`/rest/api/3/issue/${subtaskId}`);
				log?.info(`Deleted original subtask ${subtaskId}`);

				// Return the result with the new task info
				return {
					success: true,
					data: {
						message: `Subtask ${subtaskId} successfully converted to task ${newTaskKey}`,
						originalSubtaskId: subtaskId,
						newTaskId: newTaskKey,
						epicLinked: epicKey,
						task: {
							id: newTaskKey,
							jiraKey: newTaskKey,
							title: subtask.title,
							status: subtask.status,
							priority: subtask.priority
						}
					}
				};
			} catch (error: any) {
				log?.error(`Error converting subtask to task: ${error.message}`);
				return {
					success: false,
					error: {
						code: 'CONVERSION_ERROR',
						message: `Failed to convert subtask to task: ${error.message}`
					}
				};
			}
		} else {
			// Simple deletion
			log?.info(`Deleting subtask ${subtaskId}...`);

			try {
				const client = jiraClient.getClient();
				await client.delete(`/rest/api/3/issue/${subtaskId}`);

				log?.info(`Successfully deleted subtask ${subtaskId}`);
				return {
					success: true,
					data: {
						message: `Subtask ${subtaskId} successfully removed`,
						subtaskId
					}
				};
			} catch (error: any) {
				log?.error(`Error deleting subtask: ${error.message}`);
				return {
					success: false,
					error: {
						code: 'DELETE_ERROR',
						message: `Failed to delete subtask: ${error.message}`
					}
				};
			}
		}
	} catch (error: any) {
		log?.error(`Error in removeJiraSubtask: ${error.message}`);
		return {
			success: false,
			error: {
				code: 'JIRA_API_ERROR',
				message: error.message
			}
		};
	}
}

/**
 * Removes a Jira task or subtask
 * @param {string} taskId - Jira issue key to remove (e.g., "PROJ-123")
 * @param {Object} log - Logger object
 * @returns {Promise<Object>} - Result with success status and data/error
 */
export async function removeJiraTask(taskId: string, log: Logger, options: FetchOptions = {}): Promise<any> {
	try {
		// Check if Jira is enabled using the JiraClient
		const jiraClient = new JiraClient(options.jiraConfig);

		if (!jiraClient.isReady()) {
			return {
				success: false,
				error: {
					code: 'JIRA_NOT_ENABLED',
					message: 'Jira integration is not properly configured'
				}
			};
		}

		log?.info(`Removing Jira task ${taskId}`);

		// First, fetch the task to verify it exists and to get its details
		const taskResult = await jiraClient.fetchIssue(taskId, { log });

		if (!taskResult.success) {
			return {
				success: false,
				error: {
					code: 'TASK_NOT_FOUND',
					message: `Could not find task with key ${taskId}: ${taskResult.error?.message || 'Unknown error'}`
				}
			};
		}

		const task = taskResult.data;
		const isSubtask = task.issueType === 'Subtask';

		// If it's a subtask, delegate to removeJiraSubtask function
		if (isSubtask) {
			log?.info(`Task ${taskId} is a subtask. Using removeJiraSubtask instead.`);
			return await removeJiraSubtask(taskId, false, log, options);
		}

		// Check if the task has subtasks
		let subtasks = [];
		try {
			const subtasksResult = await fetchTasksFromJira(taskId, false, log);
			if (subtasksResult.success && subtasksResult.tasks) {
				subtasks = subtasksResult.tasks;
				if (subtasks.length > 0) {
					log?.info(
						`Task ${taskId} has ${subtasks.length} subtasks that need to be removed first`
					);
				}
			}
		} catch (error: any) {
			log?.warn(`Error fetching subtasks for ${taskId}: ${error.message}`);
			// Continue without subtasks information - not fatal
		}

		// Get a direct client connection
		const client = jiraClient.getClient();

		// If the task has subtasks, delete them individually first
		const subtaskResults = [];
		let subtasksRemoved = 0;

		if (subtasks.length > 0) {
			log?.info(
				`Deleting ${subtasks.length} subtasks before removing parent task ${taskId}`
			);

			for (const subtask of subtasks) {
				try {
					log?.info(`Removing subtask ${subtask.id}...`);
					const subtaskResult = await removeJiraSubtask(subtask.id, false, log, options);

					if (subtaskResult.success) {
						subtasksRemoved++;
						subtaskResults.push({
							id: subtask.id,
							success: true,
							message: `Successfully removed subtask ${subtask.id}`
						});
						log?.info(`Successfully removed subtask ${subtask.id}`);
					} else {
						subtaskResults.push({
							id: subtask.id,
							success: false,
							error: subtaskResult.error?.message || 'Unknown error'
						});
						log?.warn(
							`Failed to remove subtask ${subtask.id}: ${subtaskResult.error?.message || 'Unknown error'}`
						);
					}
				} catch (subtaskError: any) {
					subtaskResults.push({
						id: subtask.id,
						success: false,
						error: subtaskError.message
					});
					log?.error(
						`Error removing subtask ${subtask.id}: ${subtaskError.message}`
					);
				}
			}

			log?.info(`Removed ${subtasksRemoved} out of ${subtasks.length} subtasks`);

			// Re-fetch subtasks to see if any are still remaining
			try {
				const remainingSubtasksResult = await fetchTasksFromJira(
					taskId,
					false,
					log
				);
				if (
					remainingSubtasksResult.success &&
					remainingSubtasksResult.tasks &&
					remainingSubtasksResult.tasks.length > 0
				) {
					const remainingCount = remainingSubtasksResult.tasks.length;
					log?.warn(
						`There are still ${remainingCount} subtasks remaining that could not be deleted`
					);
				}
			} catch (error: any) {
				log?.warn(`Could not verify remaining subtasks: ${error.message}`);
			}
		}

		// Now attempt to delete the parent task
		try {
			await client.delete(`/rest/api/3/issue/${taskId}`);
			log?.info(`Successfully deleted task ${taskId}`);

			return {
				success: true,
				data: {
					message: `Task ${taskId} successfully removed along with ${subtasksRemoved} subtasks`,
					removedTask: task.toTaskMasterFormat(),
					subtasksRemoved: subtasksRemoved,
					subtaskResults: subtaskResults
				}
			};
		} catch (error: any) {
			log?.error(`Error deleting parent task: ${error.message}`);

			// Check if it's a permission error
			if (error.response && error.response.status === 403) {
				return {
					success: false,
					error: {
						code: 'PERMISSION_ERROR',
						message: 'You do not have permission to delete this issue'
					}
				};
			}

			// Check if it's due to remaining subtasks
			if (
				error.response &&
				error.response.status === 400 &&
				error.response.data &&
				(error.response.data.errorMessages || []).some((msg: any) =>
					msg.includes('subtask')
				)
			) {
				return {
					success: false,
					error: {
						code: 'SUBTASKS_REMAINING',
						message: `Failed to delete task: ${error.message}. Some subtasks could not be deleted.`,
						subtaskResults: subtaskResults
					}
				};
			}

			return {
				success: false,
				error: {
					code: 'DELETE_ERROR',
					message: `Failed to delete task: ${error.message}`,
					subtaskResults: subtaskResults
				}
			};
		}
	} catch (error: any) {
		log?.error(`Error in removeJiraTask: ${error.message}`);
		return {
			success: false,
			error: {
				code: 'JIRA_API_ERROR',
				message: error.message
			}
		};
	}
}

async function generateSubtasks(
	task: any,
	numSubtasks: number,
	useResearch: boolean = false,
	additionalContext: string = '',
	{ log }: { log?: Logger } = {}
): Promise<any> {
	try {
		log?.info(`Generating ${numSubtasks} subtasks for task ${task.id}: ${task.title}`);

		const systemPrompt = `You are an AI assistant helping with task breakdown for software development. 
You need to break down a high-level task into ${numSubtasks} specific subtasks that can be implemented one by one.

Subtasks should:
1. Be specific and actionable implementation steps
2. Follow a logical sequence
3. Each handle a distinct part of the parent task
4. Include clear guidance on implementation approach
5. Have appropriate dependency chains between subtasks
6. Collectively cover all aspects of the parent task

For each subtask, provide:
- A clear, specific title
- Detailed description of the task
- Dependencies on previous subtasks

Each subtask should be implementable in a focused coding session.`;

		const contextPrompt = additionalContext
			? `\n\nAdditional context to consider: ${additionalContext}`
			: '';

		const userPrompt = `Please break down this task into ${numSubtasks} specific, actionable subtasks:

Task ID: ${task.id}
Title: ${task.title}
Description: ${task.description}
Current details: ${task.details || 'None provided'}
${contextPrompt}

Return exactly ${numSubtasks} subtasks with the following JSON structure:
[
    {
      "id": 1,
      "title": "Example Task Title",
      "description": "Detailed description of the task (if needed you can use markdown formatting, e.g. headings, lists, etc.)",
	  "acceptanceCriteria": "Detailed acceptance criteria for the task following typical Gherkin syntax",
      "status": "pending",
      "dependencies": [0],
      "priority": "high",
      "details": "Detailed implementation guidance"
    },
    // ... more tasks ...
],

Note on dependencies: Subtasks can depend on other subtasks with lower IDs. Use an empty array if there are no dependencies.`;

		try {
			log?.info(`About to call generateText with system prompt length: ${systemPrompt.length} and user prompt length: ${userPrompt.length}`);
			
			const { text: response } = await generateText(userPrompt, systemPrompt, {
				maxTokens: 20000, // Reduced from 50000 to prevent timeouts
				temperature: 0.1 // Lower temperature for more consistent formatting
			});
			
			log?.info(`Completed generating subtasks for task ${task.id}`);
			
			return parseSubtasksFromText(response, 1, numSubtasks, task.id);
		} catch (error) {
			log?.error(`Error in generateText call: ${error}`);
			throw error;
		}
	} catch (error) {
		throw error;
	}
}

function parseSubtasksFromText(text: string, startId: number, expectedCount: number, parentTaskId: string): any[] {
	startId = startId || 1;
	expectedCount = expectedCount || 2; // Default to 2 subtasks if not specified

	if (!text || text.trim() === '') {
		throw new Error('Empty text provided, cannot parse subtasks');
	}

	const jsonStartIndex = text.indexOf('[');
	const jsonEndIndex = text.lastIndexOf(']');

	if (
		jsonStartIndex === -1 ||
		jsonEndIndex === -1 ||
		jsonEndIndex < jsonStartIndex
	) {
		throw new Error('Could not locate valid JSON array in the response');
	}

	const jsonText = text.substring(jsonStartIndex, jsonEndIndex + 1);
	let subtasks;

	try {
		subtasks = JSON.parse(jsonText);
	} catch (parseError: any) {
		throw new Error(`Failed to parse JSON: ${parseError.message}`);
	}

	if (!Array.isArray(subtasks)) {
		throw new Error('Parsed content is not an array');
	}

	if (expectedCount && subtasks.length !== expectedCount) {
		console.warn(
			`Expected ${expectedCount} subtasks, but parsed ${subtasks.length}`
		);
	}

	subtasks = subtasks.map((subtask, index) => {
		if (!subtask.id || subtask.id !== startId + index) {
			console.warn(
				`Correcting subtask ID from ${subtask.id || 'undefined'} to ${startId + index}`
			);
			subtask.id = startId + index;
		}

		if (subtask.dependencies && Array.isArray(subtask.dependencies)) {
			subtask.dependencies = subtask.dependencies.map((dep: any) => {
				return typeof dep === 'string' ? parseInt(dep, 10) : dep;
			});
		} else {
			subtask.dependencies = [];
		}

		subtask.status = 'pending';

		if (parentTaskId) {
			subtask.parentTaskId = parentTaskId;
		}

		return subtask;
	});

	return subtasks;
}

/**
 * Add context to a JiraTicket if context services are available
 * Uses Jira relationship resolver to find related tickets
 * @param {JiraTicket} ticket - The ticket to enhance with context
 * @param {string} ticketId - The ticket ID for context lookup
 * @param {Object} log - Logger instance
 * @param {Object} jiraConfig - Jira configuration for the session
 */
async function addContextToTask(
	ticket: any,
	ticketId: string,
	log: Logger,
	jiraConfig?: any
): Promise<any> {
	try {
		log?.info(`Starting addContextToTask for ticket ${ticketId}`);

		const jiraClient = new JiraClient(jiraConfig);

		log?.info('Created JiraClient in addContextToTask:', {
			enabled: jiraClient.enabled,
			hasClient: !!jiraClient.client,
			error: jiraClient.error,
			config: {
				hasBaseUrl: !!jiraClient.config.baseUrl,
				hasEmail: !!jiraClient.config.email,
				hasApiToken: !!jiraClient.config.apiToken,
				hasProject: !!jiraClient.config.project,
				baseUrl: jiraClient.config.baseUrl,
				email: jiraClient.config.email,
				project: jiraClient.config.project
			}
		});
		
		if (!jiraClient.isReady()) {
			log?.error('Jira client not ready in addContextToTask, skipping context');
			const validation = jiraClient.validateConfig(log);
			log?.error('Jira validation result:', validation);
			return;
		}

		const relationshipResolver = new JiraRelationshipResolver(jiraClient);

		log?.info(`Fetching related tickets for ${ticketId}...`);

		const contextPromise = relationshipResolver.resolveRelationships(ticketId, {
			depth: 2
		});

		const timeoutPromise = new Promise((_, reject) =>
			setTimeout(() => reject(new Error('Context retrieval timeout')), 30000)
		);

		try {
			const relatedData = await Promise.race([contextPromise, timeoutPromise]) as any;
			
			if (relatedData?.success && relatedData.data?.relationships && relatedData.data.relationships.length > 0) {
				ticket.relatedTickets = relatedData.data.relationships.map((rel: any) => ({
					ticket: rel.issue,
					relationship: rel.relationship
				}));
				
				log?.info(`Added ${ticket.relatedTickets.length} related tickets to ${ticketId}`);
			} else {
				log?.info(`No related tickets found for ${ticketId}`);
			}
		} catch (contextError: unknown) {
			const errorMessage = contextError instanceof Error ? contextError.message : String(contextError);
			log?.warn(`Context retrieval failed or timed out for ${ticketId}: ${errorMessage}`);
		}
	} catch (error: any) {
		log?.warn(`Context retrieval failed: ${error.message}`);
	}
}

/**
 * Add issue dependencies (dependsOn and/or blocks relationships) to a Jira issue
 * @param {string} issueKey - The Jira issue key to add dependencies to
 * @param {Object} dependencies - Object containing dependsOn and/or blocks ticket keys
 * @param {string} [dependencies.dependsOn] - Ticket key that this issue depends on
 * @param {string} [dependencies.blocks] - Ticket key that this issue blocks
 * @param {Object} options - Options object containing jiraConfig and log
 * @returns {Promise<Object>} Result object with success status and changes made
 */
export async function addIssueDependencies(
    issueKey: string,
    dependencies: { dependsOn?: string; blocks?: string },
    options: FetchOptions = {}
): Promise<{ success: boolean; changes: string[]; errors: string[] }> {
    const { jiraConfig, log } = options;
    const changes: string[] = [];
    const errors: string[] = [];

    try {
        const jiraClient = new JiraClient(jiraConfig);

        if (!jiraClient.isReady()) {
            errors.push('Jira integration is not properly configured');
            return { success: false, changes, errors };
        }

        const client = jiraClient.getClient();

        if (dependencies.dependsOn) {
            try {
                log?.info(`Adding dependency: ${issueKey} depends on ${dependencies.dependsOn}`);
                
                const linkPayload = {
                    type: {
                        name: 'Blocks'
                    },
                    inwardIssue: {
                        key: dependencies.dependsOn
                    },
                    outwardIssue: {
                        key: issueKey
                    }
                };
                
                await client.post('/rest/api/3/issueLink', linkPayload);
                changes.push(`${issueKey} now depends on ${dependencies.dependsOn}`);
                log?.info(`Successfully added dependency: ${issueKey} depends on ${dependencies.dependsOn}`);
            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                errors.push(`Failed to add dependency ${dependencies.dependsOn}: ${errorMessage}`);
                log?.error(`Error adding dependency: ${errorMessage}`);
            }
        }

        if (dependencies.blocks) {
            try {
                log?.info(`Adding blocking: ${issueKey} blocks ${dependencies.blocks}`);
                
                const linkPayload = {
                    type: {
                        name: 'Blocks'
                    },
                    inwardIssue: {
                        key: issueKey
                    },
                    outwardIssue: {
                        key: dependencies.blocks
                    }
                };
                
                await client.post('/rest/api/3/issueLink', linkPayload);
                changes.push(`${issueKey} now blocks ${dependencies.blocks}`);
                log?.info(`Successfully added blocking: ${issueKey} blocks ${dependencies.blocks}`);
            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                errors.push(`Failed to add blocking ${dependencies.blocks}: ${errorMessage}`);
                log?.error(`Error adding blocking: ${errorMessage}`);
            }
        }

        return {
            success: errors.length === 0,
            changes,
            errors
        };

    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        errors.push(`Failed to process dependencies: ${errorMessage}`);
        log?.error(`Error in addIssueDependencies: ${errorMessage}`);
        
        return {
            success: false,
            changes,
            errors
        };
    }
}
