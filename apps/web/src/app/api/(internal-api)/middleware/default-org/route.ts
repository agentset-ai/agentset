import { NextRequest, NextResponse } from "next/server";
import { isInternalMiddlewareRequest } from "@/lib/internal-api";

import { db } from "@agentset/db/client";

export const GET = async (req: NextRequest) => {
  if (!isInternalMiddlewareRequest(req)) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const searchParams = req.nextUrl.searchParams;
  const userId = searchParams.get("userId");
  const activeOrganizationId = searchParams.get("activeOrganizationId");

  if (!userId) {
    return NextResponse.json(
      { message: "userId is required" },
      { status: 400 },
    );
  }

  const findMemberOrganization = (organizationId?: string) =>
    db.organization.findFirst({
      where: {
        ...(organizationId ? { id: organizationId } : {}),
        members: {
          some: {
            userId,
          },
        },
      },
      select: {
        slug: true,
      },
    });

  // the active organization is only used if the user is still a member of it
  const organization =
    (activeOrganizationId
      ? await findMemberOrganization(activeOrganizationId)
      : null) ?? (await findMemberOrganization());

  return NextResponse.json({
    slug: organization?.slug ?? null,
  });
};
