
import { NextRequest, NextResponse } from "next/server";
import { createGoogleDriveAdminClient } from "@/lib/google-drive/admin";
import {
  requireGoogleDriveUser,
} from "@/lib/google-drive/server";
import { canReadTeamMedia } from "@/lib/google-drive/team-access";

export const runtime = "nodejs";

export async function POST() {
  return NextResponse.json({ error: "L’intégration Google Drive des équipes a été retirée." }, { status: 410 });
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ matchId: string }> },
) {
  try {
    await requireGoogleDriveUser();
    const { matchId } = await context.params;
    const admin = createGoogleDriveAdminClient();

    const { data, error } = await admin
      .from("match_media_sources")
      .select(
        "match_id,team_id,provider,external_file_id,file_name,mime_type,file_size,md5_checksum,linked_at,web_view_link",
      )
      .eq("match_id", matchId)
      .maybeSingle();

    if (error) throw error;
    if (data && !(await canReadTeamMedia(String(data.team_id)))) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    }

    return NextResponse.json({
      media: data || null,
      streamUrl: data
        ? `/api/media/matches/${encodeURIComponent(matchId)}/stream`
        : null,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur";
    return NextResponse.json(
      { error: message },
      { status: message === "UNAUTHENTICATED" ? 401 : 500 },
    );
  }
}
