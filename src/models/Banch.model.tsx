export type Branch = {
  name: string;
  ahead: number;
  behind: number;
  /** false quando a branch ainda não foi publicada (não tem upstream). */
  hasUpstream?: boolean;
};

export type BranchFileContentResponse = {
    isImage: boolean;
    isBinary: boolean;
    isPreviewable: boolean;
    content: string;
    size: number;
    lineCount: number | null;
    truncated: boolean;
    nextLine: number | null;
}

export type BranchFileMetadataResponse = {
    isBinary: boolean;
    isPreviewable: boolean;
    size: number;
}