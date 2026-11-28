export type Genre = {
  id: number;
  name: string;
  name_zh: string;
};

export type Film = {
  id: string;
  tmdb_id: number | null;
  title: string;
  original_title: string | null;
  year: number | null;
  poster_path: string | null;
  overview: string | null;
  director: string | null;
  country: string | null;
  runtime: number | null;
  genres?: Genre[];
  added_by: string;
  added_by_nickname?: string | null;
  created_at: string;
  status: string;
  can_edit?: boolean;
  can_delete?: boolean;
  can_manage?: boolean;
};