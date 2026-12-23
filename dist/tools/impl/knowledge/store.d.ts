export declare const KNOWLEDGE_DIR: string;
export interface GameKnowledge {
    placeId: number;
    gameName?: string;
    updatedAt: string;
    notes: string[];
    systems: string[];
    remotes: string[];
    scripts: string[];
    values: string[];
    flow: string[];
}
export interface KnowledgePatch {
    gameName?: string;
    notes?: string[];
    systems?: string[];
    remotes?: string[];
    scripts?: string[];
    values?: string[];
    flow?: string[];
}
export declare function readKnowledge(placeId: number): Promise<GameKnowledge | null>;
export declare function mergeKnowledge(placeId: number, patch: KnowledgePatch): Promise<GameKnowledge>;
export declare function clearKnowledge(placeId: number): Promise<boolean>;
export declare function listKnowledge(): Promise<GameKnowledge[]>;
export declare function formatKnowledge(k: GameKnowledge): string;
export declare function isKnowledgeEmpty(k: GameKnowledge): boolean;
