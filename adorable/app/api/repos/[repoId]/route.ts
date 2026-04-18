import { NextResponse } from "next/server";
import { freestyle } from "freestyle-sandboxes";
import { getOrCreateIdentitySession } from "@/lib/identity-session";
import { readRepoMetadata } from "@/lib/repo-storage";

const toErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ repoId: string }> },
) {
  const { identity } = await getOrCreateIdentitySession();
  const { repoId } = await context.params;

  const metadata = await readRepoMetadata(repoId);
  const sourceRepoId = metadata?.sourceRepoId;
  const vmId = metadata?.vm?.vmId;

  try {
    await identity.permissions.git.get({ repoId });
  } catch {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }

  const warnings: string[] = [];

  if (vmId) {
    try {
      await identity.permissions.vms.revoke({ vmId });
    } catch (error) {
      warnings.push(`Failed to revoke VM permission: ${toErrorMessage(error)}`);
    }

    try {
      await freestyle.vms.delete({ vmId });
    } catch (error) {
      warnings.push(`Failed to delete VM: ${toErrorMessage(error)}`);
    }
  }

  if (sourceRepoId) {
    try {
      await identity.permissions.git.revoke({ repoId: sourceRepoId });
    } catch (error) {
      warnings.push(
        `Failed to revoke source repo permission: ${toErrorMessage(error)}`,
      );
    }

    try {
      await freestyle.git.repos.delete({ repoId: sourceRepoId });
    } catch (error) {
      warnings.push(`Failed to delete source repo: ${toErrorMessage(error)}`);
    }
  }

  try {
    await identity.permissions.git.revoke({ repoId });
  } catch (error) {
    warnings.push(`Failed to revoke wrapper repo permission: ${toErrorMessage(error)}`);
  }

  try {
    await freestyle.git.repos.delete({ repoId });
  } catch (error) {
    warnings.push(`Failed to delete wrapper repo: ${toErrorMessage(error)}`);
    return NextResponse.json(
      {
        error: "Failed to delete project repository.",
        details: toErrorMessage(error),
        warnings,
      },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true, warnings });
}
