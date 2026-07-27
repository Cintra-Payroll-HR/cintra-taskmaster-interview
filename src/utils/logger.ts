import { getCorrelationContext } from './correlation';

const logLevel = process.env.LOG_LEVEL || 'info';
const isProduction = process.env.NODE_ENV === 'production';
const service = 'taskmaster-mcp';

const logLevels = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3
};

const currentLogLevel = logLevels[logLevel as keyof typeof logLevels] || logLevels.info;

interface LogMetadata {
    [key: string]: unknown;
}

class Logger {
    private service: string;
    private useJsonFormat: boolean;
    private boundMetadata?: LogMetadata;

    constructor(serviceName: string, productionEnvironment: boolean, boundMetadata?: LogMetadata) {
        this.service = serviceName;
        this.useJsonFormat = productionEnvironment;
        this.boundMetadata = boundMetadata;
    }

    private shouldLog(level: keyof typeof logLevels): boolean {
        return logLevels[level] >= currentLogLevel;
    }

    private formatMessage(level: string, message: string, meta?: LogMetadata): void {
        if (!this.shouldLog(level as keyof typeof logLevels)) {
            return;
        }

        const correlationContext = getCorrelationContext();

        const mergedMeta: LogMetadata = {
            ...(this.boundMetadata || {}),
            ...(meta || {})
        };

        const timestamp = new Date().toISOString();
        const logEntry = {
            timestamp,
            level: level.toUpperCase(),
            service: this.service,
            ...(correlationContext && {
                domain: correlationContext.domain,
                correlationId: correlationContext.correlationId
            }),
            message,
            ...(Object.keys(mergedMeta).length > 0 && { meta: mergedMeta })
        };

        if (this.useJsonFormat) {
            // eslint-disable-next-line no-console
            console.log(JSON.stringify(logEntry));
        } else {
            const correlationStr = correlationContext ? ` [${correlationContext.correlationId}]` : '';
            const metaStr = Object.keys(mergedMeta).length > 0 ? ` ${JSON.stringify(mergedMeta, null, 2)}` : '';
            // eslint-disable-next-line no-console
            console.log(`${timestamp} [${this.service}]${correlationStr} ${level.toUpperCase()}: ${message}${metaStr}`);
        }
    }

    debug(message: string, meta?: LogMetadata): void {
        this.formatMessage('debug', message, meta);
    }

    info(message: string, meta?: LogMetadata): void {
        this.formatMessage('info', message, meta);
    }

    warn(message: string, meta?: LogMetadata): void {
        this.formatMessage('warn', message, meta);
    }

    error(message: string, meta?: LogMetadata | Error | unknown): void {
        let errorMeta: LogMetadata | undefined;
        
        if (meta instanceof Error) {
            errorMeta = {
                error: meta.message,
                stack: meta.stack,
                name: meta.name
            };
        } else if (meta && typeof meta === 'object') {
            errorMeta = meta as LogMetadata;
        } else if (typeof meta === 'string') {
            errorMeta = { error: meta };
        } else if (meta !== undefined) {
            errorMeta = { error: String(meta) };
        }
        
        this.formatMessage('error', message, errorMeta);
    }

    /**
     * Create a child logger with pre-bound metadata
     * This is useful for tools or handlers that want to add context once at the start
     * Example: logger.child({ tool: 'get_jira_task', ticketKey: 'JAR-1234' })
     */
    child(metadata: LogMetadata): Logger {
        const mergedMetadata = {
            ...(this.boundMetadata || {}),
            ...metadata
        };
        return new Logger(this.service, this.useJsonFormat, mergedMetadata);
    }

    transports: unknown[] = [];
}

export const logger = new Logger(service, isProduction);
