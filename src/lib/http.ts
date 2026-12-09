import { NextResponse } from "next/server";
import type { ZodError } from "zod";

export function badRequest(error: ZodError) {
  return NextResponse.json({ error: "Invalid request.", issues: error.issues.map((i) => ({ path: i.path, message: i.message })) }, { status: 400 });
}

export function problem(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}
