import { ToolsClient } from "./tools-client";

export default async function ToolsSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  return <ToolsClient signInError={(await searchParams).error ?? null} />;
}
