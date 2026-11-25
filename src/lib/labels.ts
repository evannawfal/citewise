export const KIND_LABEL: Record<string, string> = { new_page: "New page", page_edit: "Page edit", technical: "Technical", outreach: "Outreach", community: "Community" };
export const STATUS_LABEL: Record<string, string> = { suggested: "Ready", in_progress: "In progress", sent: "Pitch sent", done: "Done, checking", verified: "Verified", unverified: "Not verified", dismissed: "Dismissed", superseded: "Superseded" };
export const STATUS_TONE: Record<string, "green" | "red" | "amber" | "gray" | "accent" | "blue"> = { suggested: "accent", in_progress: "amber", sent: "blue", done: "amber", verified: "green", unverified: "red", dismissed: "gray", superseded: "gray" };
export const PROBLEM_LABEL: Record<string, string> = {
  list_absent: "Missing from answers",
  list_low_rank: "Listed low",
  wrong_claim: "Wrong claim",
  page_read_rival_won: "Rival page cited instead",
  missing_page: "No page answers this",
  technical_defect: "Technical defect",
  engine_gap: "Engine gap",
  community_absent: "Absent from community",
  unclear_positioning: "Unclear positioning",
  other: "Other",
};
