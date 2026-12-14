import { NextRequest, NextResponse } from "next/server";
import { requireUser, unauthorized } from "@/lib/api";
import "pdf-parse/worker";
import { PDFParse } from "pdf-parse";

export async function POST(req: NextRequest) {
  if (!(await requireUser())) return unauthorized();

  const formData = await req.formData();
  const file = formData.get("resume");

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
  }
  if (file.type !== "application/pdf") {
    return NextResponse.json({ error: "Only PDF files are supported" }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    if (!result.text.trim()) {
      return NextResponse.json(
        { error: "Couldn't find any text in that PDF — it may be a scanned image. Try pasting the text instead." },
        { status: 422 }
      );
    }
    return NextResponse.json({ text: result.text });
  } catch (e) {
    return NextResponse.json(
      { error: `Could not read PDF: ${(e as Error).message}` },
      { status: 422 }
    );
  } finally {
    await parser.destroy();
  }
}
