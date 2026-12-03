import { ForgeError } from "../shared/errors.js";
import { LIMITS } from "../shared/limits.js";
import {
  isLocalBaseUrl,
  type CompletionRequest,
  type CompletionResponse,
  type ConnectionReport,
  type ModelProvider,
  type ToolCallRequest,
} from "./types.js";

export interface OpenAICompatibleOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  /** Injectable for tests; defaults to the global fetch. */
  fetchFn?: typeof fetch;
}

interface ChatCompletionBody {
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | null;
      tool_calls?: Array<{
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
  }>;
}

/**
 * Adapter for any OpenAI-compatible HTTP endpoint (LM Studio, Ollama's
 * /v1 route, or a remote API the user explicitly configured). It talks only
 * to the configured baseUrl — there is no fallback endpoint anywhere.
 */
export class OpenAICompatibleProvider implements ModelProvider {
  readonly id = "openai-compatible";
  readonly isLocal: boolean;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(opts: OpenAICompatibleOptions) {
    // Only http(s) endpoints are ever contacted (Milestone 5 adversarial
    // finding: file://, ftp:// etc. were previously accepted and failed
    // later with a misleading "unreachable" error). Reject anything else
    // up front with a typed error. The message names the scheme only —
    // a base URL can embed credentials in userinfo, so it is never echoed.
    let parsed: URL;
    try {
      parsed = new URL(opts.baseUrl);
    } catch {
      throw new ForgeError("INVALID_INPUT", "Provider base URL is not a valid URL.");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new ForgeError(
        "INVALID_INPUT",
        `Provider base URL must use http:// or https:// (got ${parsed.protocol}//). Local model servers (LM Studio, Ollama) and remote APIs are all http(s).`,
      );
    }
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.model = opts.model;
    if (opts.apiKey) this.apiKey = opts.apiKey;
    this.timeoutMs = opts.timeoutMs ?? LIMITS.providerTimeoutMs;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.isLocal = isLocalBaseUrl(this.baseUrl);
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { "content-type": "application/json" };
    if (this.apiKey) h["authorization"] = `Bearer ${this.apiKey}`;
    return h;
  }

  /** Removes the configured API key from any text that might be shown or logged. */
  private redact(text: string): string {
    if (this.apiKey && text.includes(this.apiKey)) {
      return text.split(this.apiKey).join("[redacted]");
    }
    return text;
  }

  async testConnection(): Promise<ConnectionReport> {
    const started = Date.now();
    const warnings: string[] = [
      "Tool-calling support cannot be verified from the models endpoint; it is reported as unknown, not guessed.",
    ];
    if (!this.isLocal) {
      warnings.push(
        "This endpoint is REMOTE. Workspace content read by tools will be sent to it. It is used only because it was explicitly configured.",
      );
    }
    if (!this.model) {
      warnings.push("No model id configured (FORGEAGENT_MODEL is empty).");
    }
    try {
      const res = await this.fetchFn(`${this.baseUrl}/models`, {
        method: "GET",
        headers: this.headers(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        return {
          ok: false,
          providerId: this.id,
          isLocal: this.isLocal,
          baseUrl: this.baseUrl,
          model: this.model,
          toolCalling: "unknown",
          warnings,
          error: `Endpoint answered HTTP ${res.status}.`,
          latencyMs,
        };
      }
      const body = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = (body.data ?? []).map((m) => m.id).filter((x): x is string => !!x);
      return {
        ok: true,
        providerId: this.id,
        isLocal: this.isLocal,
        baseUrl: this.baseUrl,
        model: this.model,
        models,
        toolCalling: "unknown",
        warnings,
        latencyMs,
      };
    } catch (err) {
      return {
        ok: false,
        providerId: this.id,
        isLocal: this.isLocal,
        baseUrl: this.baseUrl,
        model: this.model,
        toolCalling: "unknown",
        warnings,
        error: this.redact(
          `Could not reach the endpoint: ${err instanceof Error ? err.message : String(err)}`,
        ),
        latencyMs: Date.now() - started,
      };
    }
  }

  async complete(req: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse> {
    if (!this.model) {
      throw new ForgeError(
        "PROVIDER_ERROR",
        "No model id configured. Set FORGEAGENT_MODEL to a model served by the endpoint.",
      );
    }
    const payload: Record<string, unknown> = {
      model: this.model,
      messages: req.messages.map((m) => ({
        role: m.role,
        // Image attachments (v1.3) go as OpenAI-style content parts.
        // A model that cannot accept images rejects the request; that
        // provider error surfaces to the user — images are never
        // silently dropped here.
        content:
          m.images && m.images.length > 0
            ? [
                { type: "text", text: m.content },
                ...m.images.map((url) => ({ type: "image_url", image_url: { url } })),
              ]
            : m.content,
        ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
        ...(m.name ? { name: m.name } : {}),
      })),
    };
    if (req.tools && req.tools.length > 0) {
      payload["tools"] = req.tools.map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));
    }
    // Reasoning effort (v1.2): sent only when the user picked a level
    // other than Auto. Servers/models that do not support it ignore the
    // unknown field; nothing here retries or adapts when they reject it.
    if (req.effort) {
      payload["reasoning_effort"] = req.effort;
    }
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(payload),
        signal: combined,
      });
    } catch (err) {
      if (signal?.aborted) throw new ForgeError("ABORTED", "Provider request was cancelled.");
      throw new ForgeError(
        "PROVIDER_UNREACHABLE",
        this.redact(
          `Could not reach the model endpoint at ${this.baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    }
    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      throw new ForgeError(
        "PROVIDER_ERROR",
        this.redact(`Model endpoint answered HTTP ${res.status}: ${bodyText.slice(0, 500)}`),
      );
    }
    let body: ChatCompletionBody;
    try {
      body = (await res.json()) as ChatCompletionBody;
    } catch {
      throw new ForgeError("PROVIDER_ERROR", "Model endpoint returned malformed JSON.");
    }
    const choice = body.choices?.[0];
    if (!choice?.message) {
      throw new ForgeError("PROVIDER_ERROR", "Model endpoint returned no message choice.");
    }
    const toolCalls: ToolCallRequest[] = (choice.message.tool_calls ?? []).map((tc, i) => {
      const rawArgs = tc.function?.arguments ?? "";
      let args: unknown = rawArgs;
      try {
        args = JSON.parse(rawArgs);
      } catch {
        // Keep the raw string: the agent loop validates tool arguments and
        // reports the malformed call instead of executing anything.
      }
      return { id: tc.id ?? `call_${i}`, name: tc.function?.name ?? "", arguments: args };
    });
    return {
      text: choice.message.content ?? null,
      toolCalls,
      ...(choice.finish_reason ? { finishReason: choice.finish_reason } : {}),
      ...(body.usage
        ? {
            usage: {
              ...(typeof body.usage.prompt_tokens === "number"
                ? { promptTokens: body.usage.prompt_tokens }
                : {}),
              ...(typeof body.usage.completion_tokens === "number"
                ? { completionTokens: body.usage.completion_tokens }
                : {}),
              ...(typeof body.usage.total_tokens === "number"
                ? { totalTokens: body.usage.total_tokens }
                : {}),
            },
          }
        : {}),
    };
  }
}
