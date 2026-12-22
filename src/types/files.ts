/** Types of the `files` feature (mirrors `engine/note_files.rs`). */

/** A note that changed its path. */
export interface FilePathChange {
  from: string;
  to: string;
}

/** Result of a rename or move. */
export interface FileChange {
  from: string;
  to: string;
  /** Notes (new paths) whose links were rewritten. */
  updated_notes: string[];
  updated_links: number;
  /** Every note that now has another path. */
  moved: FilePathChange[];
  /** Notes whose links could not be checked or written. */
  skipped_notes: string[];
}

/** A note or folder that was moved to the trash. */
export interface TrashedItem {
  from: string;
  /** Entry name in `.trash`. */
  trash_name: string;
  is_folder: boolean;
  /** Former paths of all notes that went with it. */
  notes: string[];
}

/** One entry of the vault trash. */
export interface TrashEntry {
  trash_name: string;
  name: string;
  /** Vault-relative path it is restored to. */
  original_path: string;
  /** RFC 3339, when known. */
  trashed_at: string | null;
  is_folder: boolean;
}

/** A restored trash entry. */
export interface RestoredItem {
  path: string;
  is_folder: boolean;
}
