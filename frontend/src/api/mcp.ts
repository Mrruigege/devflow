export type McpSourceType = 'BUILTIN' | 'EXTERNAL' | 'CUSTOM_GATEWAY';

export interface McpItem {
  id: number;
  code: string;
  name: string;
  description: string;
  sourceType: McpSourceType | string;
  transportType: string;
  configJson: string;
  gatewayEndpoint?: string | null;
  builtin: boolean;
  enabled: boolean;
  publicVisible?: boolean;
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface McpToolsResult {
  reachable: boolean;
  detail?: string;
  statusCode?: number;
  protocolVersion?: string;
  serverInfo?: { name?: string; version?: string };
  tools?: McpTool[];
}

export interface CustomMcpTool {
  id: number;
  mcpServerId: number;
  toolName: string;
  description: string;
  inputSchemaJson: string;
  httpMethod: string;
  pathTemplate: string;
  queryTemplateJson?: string | null;
  headersTemplateJson?: string | null;
  bodyTemplate?: string | null;
  responseExtractPath?: string | null;
  timeoutMs: number;
  enabled: boolean;
}

export interface CustomMcpToolTestResult {
  ok: boolean;
  statusCode: number;
  elapsedMs: number;
  method: string;
  resolvedUrl: string;
  data: unknown;
  truncated: boolean;
  error?: string | null;
}

export interface OpenApiCandidate {
  toolName: string;
  description: string;
  httpMethod: string;
  pathTemplate: string;
  inputSchemaJson: string;
  queryTemplateJson?: string | null;
  headersTemplateJson?: string | null;
  bodyTemplate?: string | null;
  tag?: string;
}

export interface OpenApiPreviewResult {
  specTitle: string;
  specVersion: string;
  suggestedBaseUrl: string;
  tools: OpenApiCandidate[];
}

export interface OpenApiApplyResult {
  imported: number;
  updated: number;
  skipped: number;
  errors: string[];
}

export interface McpCallLogItem {
  id: number;
  toolName: string;
  callerSource: string;
  httpMethod?: string | null;
  resolvedUrl?: string | null;
  requestArgsJson?: string | null;
  statusCode: number;
  success: boolean;
  elapsedMs: number;
  truncated: boolean;
  errorMessage?: string | null;
  responsePreview?: string | null;
  createdAt: string;
}

export const DEFAULT_MCP_CONFIG = JSON.stringify(
  { command: 'npx', args: ['-y', '@modelcontextprotocol/server-example'] },
  null,
  2,
);

export const DEFAULT_CUSTOM_GATEWAY_CONFIG = JSON.stringify(
  {
    baseUrl: 'https://api.example.com',
    headers: {
      Authorization: 'Bearer your-downstream-token',
    },
    secrets: {},
    defaultTimeoutMs: 10000,
    maxResponseChars: 12000,
  },
  null,
  2,
);

export const DEFAULT_CUSTOM_TOOL_SCHEMA = JSON.stringify(
  {
    type: 'object',
    required: ['id'],
    properties: {
      id: { type: 'string', description: '业务主键 ID' },
    },
  },
  null,
  2,
);

const SECRET_KEY_RE = /(token|secret|passw|api[-_]?key|authorization|cookie|credential)/i;

/** 递归脱敏配置中的密钥类字段，避免在详情页默认明文展示 */
function maskSecrets(value: unknown, insideSecrets = false): unknown {
  if (Array.isArray(value)) return value.map((v) => maskSecrets(v, insideSecrets));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, val]) => {
        if (key === 'secrets' && val && typeof val === 'object' && !Array.isArray(val)) {
          return [key, maskSecrets(val, true)];
        }
        return [
          key,
          insideSecrets || SECRET_KEY_RE.test(key) ? '••••••••' : maskSecrets(val, false),
        ];
      }),
    );
  }
  return value;
}

export function prettyConfig(configJson: string, reveal: boolean): string {
  try {
    const parsed = JSON.parse(configJson);
    return JSON.stringify(reveal ? parsed : maskSecrets(parsed), null, 2);
  } catch {
    return configJson;
  }
}

export function isCustomGateway(item?: Pick<McpItem, 'sourceType'> | null): boolean {
  return item?.sourceType?.toUpperCase() === 'CUSTOM_GATEWAY';
}

/** 从配置中提取便于展示的连接目标 */
export function describeTarget(item: McpItem): string {
  if (isCustomGateway(item)) {
    try {
      const config = JSON.parse(item.configJson) as { baseUrl?: string };
      return config.baseUrl || item.gatewayEndpoint || '-';
    } catch {
      return item.gatewayEndpoint || '-';
    }
  }
  try {
    const config = JSON.parse(item.configJson) as {
      command?: string;
      args?: unknown[];
      url?: string;
    };
    if (item.transportType === 'stdio') {
      return [config.command, ...(Array.isArray(config.args) ? config.args : [])]
        .filter(Boolean)
        .join(' ') || '-';
    }
    return config.url || '-';
  } catch {
    return '-';
  }
}
