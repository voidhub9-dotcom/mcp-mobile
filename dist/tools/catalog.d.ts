export interface ToolCatalogEntry {
    name: string;
    title: string;
    description: string;
    category: string;
    categoryOrder: number;
    requiresClient: boolean;
    inputSchema: Record<string, unknown>;
}
export interface CatalogToolImage {
    data: string;
    mimeType: string;
}
export interface CatalogToolCallResult {
    text: string;
    images: CatalogToolImage[];
    isError: boolean;
}
export declare const TOOL_CATEGORIES: readonly ["Discovery & Inspection", "Scripts & Code", "Execution & Testing", "Remotes & Security", "GUI & Screenshots", "Clients & Control", "Knowledge & AI Loop", "Other"];
export declare function getMcpToolCatalog(): Promise<ToolCatalogEntry[]>;
export declare function getMcpToolMap(): Promise<Map<string, ToolCatalogEntry>>;
export declare function getRegisteredToolNames(): Promise<string[]>;
export declare function callCatalogTool(name: string, args?: Record<string, unknown>): Promise<CatalogToolCallResult>;
