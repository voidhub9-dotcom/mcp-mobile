export type TokType = "name" | "keyword" | "number" | "string" | "op" | "comment";
export interface Tok {
    t: TokType;
    v: string;
    line: number;
    s: number;
    e: number;
}
export declare function tokenize(src: string): Tok[];
export declare function codeTokens(src: string): Tok[];
export interface Block {
    kind: "function" | "if" | "do" | "while" | "for" | "repeat";
    start: number;
    bodyStart: number;
    end: number;
}
export interface BlockProblem {
    line: number;
    message: string;
}
export declare function matchBlocks(toks: Tok[]): {
    blocks: Block[];
    problems: BlockProblem[];
};
export declare function matchBrackets(toks: Tok[]): Map<number, number>;
