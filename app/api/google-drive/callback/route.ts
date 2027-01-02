import { NextResponse } from "next/server";

export function GET() {
  return NextResponse.json({ error: "L’intégration Google Drive des équipes a été retirée." }, { status: 410 });
}
