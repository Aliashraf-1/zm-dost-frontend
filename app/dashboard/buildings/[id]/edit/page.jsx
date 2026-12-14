"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Building2 } from "lucide-react";
import BuildingForm from "@/components/buildings/BuildingForm";
import { buildingAPI } from "@/lib/api";

export default function EditBuildingPage() {
  const params = useParams();
  const id = String(params?.id || "");
  const [requestState, setRequestState] = useState({
    id: "",
    building: null,
    loading: true,
    error: "",
  });

  useEffect(() => {
    if (!id) return;
    let active = true;

    buildingAPI.getById(id)
      .then((response) => {
        if (active) {
          setRequestState({
            id,
            building: response.data?.data || null,
            loading: false,
            error: "",
          });
        }
      })
      .catch((requestError) => {
        if (active) {
          setRequestState({
            id,
            building: null,
            loading: false,
            error: requestError.response?.data?.message || "Could not load this building.",
          });
        }
      });

    return () => {
      active = false;
    };
  }, [id]);

  const isCurrentRequest = requestState.id === id;
  const loading = !isCurrentRequest || requestState.loading;
  const building = isCurrentRequest ? requestState.building : null;
  const error = isCurrentRequest ? requestState.error : "";

  if (loading) {
    return (
      <div className="mx-auto flex min-h-[360px] max-w-4xl items-center justify-center text-sm text-muted-foreground">
        Loading building details...
      </div>
    );
  }

  if (!building) {
    return (
      <div className="mx-auto max-w-4xl rounded-2xl border border-border bg-card p-6">
        <Link href="/dashboard/buildings" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft size={16} /> Back to Buildings
        </Link>
        <div className="mt-6 flex items-start gap-3 rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-300">
          <Building2 size={18} className="mt-0.5 shrink-0" />
          <p>{error || "Building not found."}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-8">
        <Link href="/dashboard/buildings" className="mb-5 inline-flex items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground">
          <ArrowLeft size={16} /> Back to Buildings
        </Link>
        <p className="mb-1 text-sm font-medium text-indigo-400">Property Management</p>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Edit {building.buildingNo}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Update the building information below.
        </p>
      </div>

      <BuildingForm initialData={building} mode="edit" />
    </div>
  );
}
