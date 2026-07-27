import dotenv from 'dotenv';
dotenv.config();

import { FastMCP } from 'fastmcp';
import { logger } from './utils/logger';
import express from 'express';
import * as http from 'http';

interface JiraSession {
	JIRA_API_URL: string;
	JIRA_EMAIL: string;
	JIRA_API_TOKEN: string;
	JIRA_PROJECT: string;
	CLOUD_ID: string;
	[key: string]: unknown;
}

import { registerGetTaskTool } from './server/tools/get-task';
import { registerNextTaskTool } from './server/tools/next-task';
import { registerSetTaskStatusTool } from './server/tools/set-task-status';
import { registerAddTaskTool } from './server/tools/add-task';
import { registerUpdateTaskTool } from './server/tools/update-task';
import { registerRemoveTaskTool } from './server/tools/remove-task';
import { registerAddJiraCommentTool } from './server/tools/add-jira-comment';
import { registerExpandJiraTaskTool } from './server/tools/expand-jira-task';
import { registerAddTestStrategyTool } from './server/tools/add-test-strategy';
import { registerSearchJiraIssuesUsingJqlTool } from './server/tools/search-jira-issues-using-jql';

async function startServer() {
	try {
		logger.info('🚀 SERVER_STARTUP: Starting Taskmaster MCP with FastMCP...');

	const server = new FastMCP<JiraSession>({
		name: 'taskmaster-mcp',
		version: '1.0.0',
		instructions: `Taskmaster provides Jira tools with AI-structured content, proper ADF formatting and workflow integration.

Jira Tool quick-reference:
- searchJiraIssuesUsingJql: Search for Jira issues using JQL. Use this to find issues before fetching full details with get_jira_task.
- add_jira_issue: Create new Jira tickets (with AI-generated frameworks, acceptance criteria, and ADF formatting)
- update_jira_task: Update existing tickets via AI regeneration. Do NOT use this to add a test plan/strategy — use add_test_strategy instead.
- get_jira_task: Fetch full ticket details. Parameter: 'issueKey' (e.g. PROJ-123) — NOT 'id' or 'taskId'.
- remove_jira_task: Delete Jira tickets
- add_jira_comment: Add comments to tickets
- set_jira_task_status: Transition ticket status
- add_test_strategy: Generate and add a test plan/test strategy to a ticket (also known as "test plan"). Use this whenever the user asks to add, create, or populate a test plan or test strategy.
- next_jira_task: Get the next prioritised task from the backlog
- expand_jira_task: Break a ticket into subtasks`,
		authenticate: async (req) => {
			const headers = req.headers;

			const session: JiraSession = {
				JIRA_API_URL: (headers['x-jira-api-url'] as string) || '',
				JIRA_EMAIL: (headers['x-atlassian-email'] as string) || '',
				JIRA_API_TOKEN: (headers['x-jira-api-token'] as string) || '',
				JIRA_PROJECT: (headers['x-jira-project'] as string) || '',
				CLOUD_ID: (headers['x-cloud-id'] as string) || ''
			};

			logger.debug('🔐 FastMCP authenticate session:', {
				hasEmail: !!session.JIRA_EMAIL,
				email: session.JIRA_EMAIL || 'NOT_SET',
				project: session.JIRA_PROJECT || 'NOT_SET'
			});

			return session;
		}
	});

		logger.info('📝 Registering tools with FastMCP...');

	registerGetTaskTool(server);
	registerNextTaskTool(server);
	registerSetTaskStatusTool(server);
	registerAddTaskTool(server);
	registerUpdateTaskTool(server);
	registerRemoveTaskTool(server);
	registerAddJiraCommentTool(server);
	registerExpandJiraTaskTool(server);
	registerAddTestStrategyTool(server);
	registerSearchJiraIssuesUsingJqlTool(server);

		logger.info('✅ All tools registered with FastMCP');

	const PUBLIC_PORT = parseInt(process.env.PORT || '3000', 10);
	const INTERNAL_PORT = PUBLIC_PORT + 1000;
	const isProduction = process.env.NODE_ENV === 'production';

	await server.start({
		transportType: 'httpStream',
		httpStream: {
			host: 'localhost', // Only accessible internally
			port: INTERNAL_PORT,
			stateless: true,
			enableJsonResponse: false,
			endpoint: '/mcp'
		}
	});

	logger.info('✅ FastMCP started on internal port', { port: INTERNAL_PORT });

	const app = express();
	app.disable('x-powered-by');

	app.use((req, res, next) => {
		res.header('Access-Control-Allow-Origin', '*');
		res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
		res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, MCP-Protocol-Version');
		res.header('Access-Control-Max-Age', '86400');

		if (req.method === 'OPTIONS') {
			res.sendStatus(200);
			return;
		}
		next();
	});

	app.use(express.json({
		limit: '50mb',
		verify: (req, res, buf) => {
			(req as any).rawBody = buf.toString('utf8');
		}
	}));
	app.use(express.urlencoded({ extended: true, limit: '50mb' }));

	const { correlationMiddleware } = await import('./middleware/correlation-middleware');
	app.use(correlationMiddleware);

	app.get('/health', (req, res) => {
		res.status(200).json({ status: 'healthy', timestamp: new Date().toISOString() });
	});

	app.get('/mcp', (_req, res) => {
		res.status(405).set('Allow', 'POST').send('Method Not Allowed');
	});
	app.delete('/mcp', (_req, res) => {
		res.status(405).set('Allow', 'POST').send('Method Not Allowed');
	});

	app.use('/mcp', async (req, res, next) => {
		const headers = req.headers;
		const hasHeaderAuth = !!headers['x-jira-api-token'];

		if (!headers['x-jira-api-url'] && process.env.JIRA_API_URL) {
			req.headers['x-jira-api-url'] = process.env.JIRA_API_URL;
		}

		const allowUnauthLocal = process.env.ALLOW_UNAUTHENTICATED_LOCAL === 'true';
		const isLocalhost = req.ip === '127.0.0.1' || req.ip === '::1' || req.ip === '::ffff:127.0.0.1' || req.hostname === 'localhost';
		if (!hasHeaderAuth && allowUnauthLocal && isLocalhost) {
			const envJiraToken = process.env.JIRA_API_TOKEN;
			const envJiraEmail = process.env.JIRA_EMAIL;
			const envJiraProject = process.env.JIRA_PROJECT;
			const envCloudId = process.env.ATLASSIAN_CLOUD_ID;

			if (envJiraToken && envJiraEmail) {
				logger.info('Using environment credentials for unauthenticated local request');
				req.headers['x-jira-api-token'] = envJiraToken;
				req.headers['x-atlassian-email'] = envJiraEmail;
				if (envJiraProject) {
					req.headers['x-jira-project'] = envJiraProject;
				}
				if (envCloudId) {
					req.headers['x-cloud-id'] = envCloudId;
				}
				return next();
			}
		}

		if (!hasHeaderAuth) {
			logger.warn('Authentication required - no credentials provided');
			return res.status(401).json({
				error: 'unauthorized',
				error_description: 'Provide x-jira-api-token and x-atlassian-email headers, or set ALLOW_UNAUTHENTICATED_LOCAL=true along with JIRA_API_TOKEN and JIRA_EMAIL in .env for local development.'
			});
		}

		return next();
	});

	app.use('/mcp', async (req, res) => {
		try {
			const url = new URL(req.url, `http://localhost:${PUBLIC_PORT}`);
			let sessionId = url.searchParams.get('sessionId');

			if (!sessionId) {
				sessionId = `session_${Date.now()}_${Math.random().toString(36).substring(7)}`;
			}
			url.searchParams.set('sessionId', sessionId);
			const queryString = url.search;

			const headers: any = {
				'Content-Type': req.headers['content-type'] || 'application/json',
				'Accept': 'application/json, text/event-stream',
			};

			['x-jira-api-url', 'x-atlassian-email', 'x-jira-api-token', 'x-jira-project', 'x-cloud-id'].forEach(header => {
				if (req.headers[header]) {
					headers[header] = req.headers[header];
				}
			});

			['mcp-session-id', 'mcp-protocol-version', 'last-event-id'].forEach(header => {
				if (req.headers[header]) {
					headers[header] = req.headers[header];
				}
			});

			// Proxy request to FastMCP over localhost HTTP. Using plain HTTP here is intentional —
			// this is internal loopback IPC between two processes on the same host, never exposed
			// externally. Adding TLS for loopback traffic would add overhead with no security benefit.
			const proxyReq = http.request({
				hostname: 'localhost',
				port: INTERNAL_PORT,
				path: `/mcp${queryString}`,
				method: req.method,
				headers: headers
			}, (proxyRes) => {
				res.status(proxyRes.statusCode || 500);
				Object.keys(proxyRes.headers).forEach(key => {
					const value = proxyRes.headers[key];
					if (value) res.setHeader(key, value);
				});
				proxyRes.pipe(res);
			});

			proxyReq.on('error', (error) => {
				logger.error('Error forwarding to FastMCP:', error);
				if (!res.headersSent) {
					res.status(500).json({ error: 'Failed to forward request to FastMCP' });
				}
			});

			if (req.body && Object.keys(req.body).length > 0) {
				proxyReq.write(JSON.stringify(req.body));
			}
			proxyReq.end();
		} catch (error) {
			logger.error('Error in /mcp handler:', error);
			res.status(500).json({ error: 'Internal server error' });
		}
	});

	const host = isProduction ? '0.0.0.0' : 'localhost';
	app.listen(PUBLIC_PORT, host, () => {
		logger.info('🚀 Server started successfully', {
			publicPort: PUBLIC_PORT,
			internalPort: INTERNAL_PORT,
			host,
			mode: 'stateless',
			endpoints: {
				mcp: '/mcp',
				health: '/health'
			},
			authModes: ['header-based'],
			environment: isProduction ? 'Production' : 'Local Development'
		});
	});

	} catch (error) {
		logger.error('Critical error in startServer():', error);
		throw error;
	}
}

(async () => {
    try {
        await startServer();
        logger.info('✅ FastMCP server initialized and ready for requests');
    } catch (error) {
        logger.error('❌ FastMCP server startup failed:', error);
        process.exit(1);
    }
})();

let shuttingDown = false;
function gracefulShutdown(signal: string): void {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Received ${signal} — shutting down`);
    process.exit(0);
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
