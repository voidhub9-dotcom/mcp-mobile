import type { IncomingMessage, ServerResponse } from "http";
export declare function authRequired(): boolean;
export declare function serverTokenMatches(provided: string | null | undefined): boolean;
export declare function bearerToken(req: IncomingMessage): string | null;
export declare const AUTH_COOKIE = "voidhub_rpc_auth";
export declare function readCookies(req: IncomingMessage): Record<string, string>;
export declare function hasValidAuthCookie(req: IncomingMessage): boolean;
export declare function setAuthCookie(req: IncomingMessage, res: ServerResponse): void;
export declare function clearAuthCookie(req: IncomingMessage, res: ServerResponse): void;
/**
 * Cookie-authenticated POSTs must come from this site. SameSite=Lax already
 * blocks cross-site POSTs from carrying the cookie; this is belt and braces.
 */
export declare function sameOrigin(req: IncomingMessage): boolean;
/**
 * Is this request allowed? Accepts (in order) no-auth mode, a Bearer header,
 * a `server_token` form field (and then remembers the device), or the cookie.
 */
export declare function authorize(req: IncomingMessage, res: ServerResponse, formToken?: string | null): boolean;
export declare function escapeHtml(value: string): string;
export declare function sendJson(res: ServerResponse, status: number, value: unknown): void;
export declare function redirect(res: ServerResponse, location: string): void;
export declare function wantsJson(req: IncomingMessage): boolean;
export declare function parseForm(raw: string, contentType: string | undefined): Record<string, string>;
export type Tone = "ok" | "error" | "info";
export declare function icon(name: string, size?: number, strokeWidth?: number): string;
export declare const LOGO_SVG: (size?: number) => string;
export interface PageOptions {
    title: string;
    /** Right side of the header (e.g. a status pill). */
    headerRight?: string;
    body: string;
    /** Inline script, sent with a CSP nonce. */
    script?: string;
    /** Hide the back-to-dashboard button (e.g. on login screen). */
    hideBackLink?: boolean;
}
export declare function header(right?: string, hideBackLink?: boolean): string;
export declare function toast(tone: Tone, html: string): string;
export declare function renderPage(opts: PageOptions, nonce?: string): string;
export declare function sendPage(res: ServerResponse, status: number, opts: PageOptions): void;
export interface MessageExtras {
    /** Short code shown in a red chip, e.g. Discord's error code. */
    code?: string;
    /** Numbered "How to fix" steps (HTML allowed). */
    steps?: string[];
    /** Extra HTML in a card under the hero (e.g. a <pre> with the raw error). */
    detail?: string;
    /** Where the button goes (default: back to /auth/discord). */
    href?: string;
}
/** Full-screen message: icon badge, big title, explanation, optional steps, one button. */
export declare function sendMessage(res: ServerResponse, status: number, tone: Tone, title: string, html: string, buttonLabel?: string, extras?: MessageExtras): void;
/** Kept for older callers. */
export declare function sendHtml(res: ServerResponse, status: number, title: string, bodyHtml: string): void;
