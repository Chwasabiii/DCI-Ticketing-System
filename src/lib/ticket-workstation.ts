import type { Asset } from "@/lib/types";

export function getInitialRequesterAsset(assets: Asset[], requesterId: string, requestedAssetId?: string | null) {
  const activeAssets = assets.filter((asset) =>
    asset.status === "active" && (!asset.assigned_to || asset.assigned_to === requesterId)
  );
  return activeAssets.find((asset) => String(asset.id) === requestedAssetId)
    ?? activeAssets.find((asset) => asset.assigned_to === requesterId)
    ?? null;
}

export function buildTicketRequesterSnapshot(
  requesterDepartmentId: number,
  requestedLocation: string | null,
  assetLocation: string | null
) {
  return {
    requester_department_id: requesterDepartmentId,
    location_snapshot: requestedLocation?.trim() || assetLocation?.trim() || null
  };
}
