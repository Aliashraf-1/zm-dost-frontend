"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ClipboardPaste,
  LoaderCircle,
  Trash2,
  WandSparkles,
} from "lucide-react";
import { revenueAPI } from "@/lib/api";
import { useBuildings } from "@/context/BuildingContext";

const EXPENSE_CATEGORIES = ["Electricity Bill", "Internet Bill", "Maintenance", "Salary", "Other"];
const INCOME_TYPES = ["Rent", "Security", "Other"];

function errorMessage(error) {
  return error.response?.data?.message || error.message || "The bulk paste request failed.";
}

function getBuildingId(building) {
  return building?._id || building?.id || "";
}

function getRoomId(room) {
  return room?._id || room?.id || "";
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const parsed = new Date(`${value}T12:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function warningStillApplies(warning, row) {
  const text = String(warning || "").toLowerCase();
  if (text.includes("rental tenant/unit was not matched") && row.unitId) return false;
  if (text.includes("security tenant/unit was not matched") && row.unitId) return false;
  if (text.includes("more than one unit or tenant matched") && row.unitId) return false;
  if (text.includes("building appears to be mentioned") && (row.buildingId || row.buildingReviewedAsOverall)) return false;
  if (text.includes("salary employee was not matched") && row.employeeId) return false;
  if (text.includes("more than one employee matched") && row.employeeId) return false;
  if ((text.includes("date value was invalid") || text.includes("date could not be parsed")) && isValidDate(row.date) && row.dateTouched) return false;
  return true;
}

export default function BulkPastePanel({
  kind,
  buildings = [],
  employees = [],
  onClose,
  onSaveBulk,
}) {
  const { loadBuildings } = useBuildings();
  const [rawText, setRawText] = useState("");
  const [preview, setPreview] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const selectedRecords = useMemo(
    () => (preview?.records || []).filter((record) => record.included !== false),
    [preview],
  );

  const getSelectedBuilding = (record) => buildings.find(
    (building) => String(getBuildingId(building)) === String(record.buildingId || ""),
  );

  const getUnitOptions = (record) => {
    const building = getSelectedBuilding(record);
    const rooms = building?.rooms || [];
    if (kind === "income" && ["Rent", "Security"].includes(record.type)) {
      return rooms.filter((room) => room.status === "Rented");
    }
    return rooms;
  };

  const getReviewIssues = (record) => {
    const issues = [];
    if (!Number.isFinite(Number(record.amount)) || Number(record.amount) <= 0) issues.push("Enter an amount greater than zero.");
    if (!isValidDate(record.date)) issues.push("Choose a valid transaction date.");
    if (!String(record.category || "").trim()) issues.push("Choose or enter a category.");
    const selectedBuilding = getSelectedBuilding(record);
    if (record.buildingId && !selectedBuilding) issues.push("The selected building is no longer available; choose another building.");
    if (record.unitId && (!selectedBuilding || !(selectedBuilding.rooms || []).some((room) => String(getRoomId(room)) === String(record.unitId)))) {
      issues.push("The selected unit is no longer available in this building.");
    }
    const unresolvedBuilding = (record.warnings || []).some((warning) => String(warning).toLowerCase().includes("building appears to be mentioned"));
    if (unresolvedBuilding && !record.buildingId && !record.buildingReviewedAsOverall) {
      issues.push("Select the mentioned building or explicitly mark this as General / Overall.");
    }
    if (kind === "income" && record.type === "Other" && ["Rent", "Security"].includes(String(record.category || "").trim())) {
      issues.push("Choose Rent or Security as the income type for that category.");
    }
    if (kind === "income" && ["Rent", "Security"].includes(record.type)) {
      const building = getSelectedBuilding(record);
      const room = (building?.rooms || []).find((item) => String(getRoomId(item)) === String(record.unitId || ""));
      if (!room || room.status !== "Rented" || !room.tenant?.name) issues.push("Select a currently rented unit and tenant.");
    }
    if (kind === "expense" && String(record.category || "").trim() === "Salary") {
      const selectedEmployee = employees.find((employee) => String(employee._id || employee.id) === String(record.employeeId || ""));
      if (!selectedEmployee) issues.push("Select an employee for this salary expense.");
    }
    return issues;
  };

  const updateRecord = (recordIndex, changes) => {
    setPreview((current) => {
      if (!current) return current;
      const records = current.records.map((record, index) => {
        if (index !== recordIndex) return record;
        const next = { ...record, ...changes };
        const activeWarnings = (next.warnings || []).filter((warning) => warningStillApplies(warning, next));
        const reviewWarnings = activeWarnings.some((warning) => {
          const text = String(warning).toLowerCase();
          return text.includes("could not be matched") ||
            text.includes("current rented unit") ||
            text.includes("more than one unit or tenant") ||
            text.includes("different building") ||
            text.includes("date value was invalid") ||
            text.includes("date could not be parsed") ||
            text.includes("salary employee was not matched") ||
            text.includes("more than one employee matched");
        });
        next.needsReview = getReviewIssues(next).length > 0 || reviewWarnings;
        return next;
      });
      return {
        ...current,
        records,
        summary: {
          ...current.summary,
          needsReview: records.filter((record) => record.needsReview || getReviewIssues(record).length > 0).length,
        },
      };
    });
  };

  const parsePaste = async () => {
    if (!rawText.trim()) {
      setError("Paste one or more rows to preview.");
      return;
    }
    setParsing(true);
    setError("");
    try {
      const response = await revenueAPI.previewBulk({ kind, rawText });
      const data = response.data.data;
      setPreview({
        ...data,
        records: (data.records || []).map((record) => ({ ...record, included: true, dateTouched: false })),
      });
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setParsing(false);
    }
  };

  const saveSelected = async () => {
    const issues = selectedRecords.flatMap((record) => getReviewIssues(record));
    if (!selectedRecords.length) {
      setError("Select at least one parsed row to save.");
      return;
    }
    if (issues.length) {
      setError("Fix the required fields in selected rows or remove those rows before saving.");
      return;
    }
    if (typeof onSaveBulk !== "function") {
      setError("Bulk save is not available from this screen.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const rowsToSave = selectedRecords.map((record) => Object.fromEntries(
        Object.entries(record).filter(([key]) => key !== "included" && key !== "dateTouched"),
      ));
      await onSaveBulk(rowsToSave);
      if (kind === "income" && rowsToSave.some((record) => ["Rent", "Security"].includes(record.type))) {
        await loadBuildings();
      }
      onClose?.();
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setSaving(false);
    }
  };

  const clearPreview = () => {
    setPreview(null);
    setError("");
  };

  return (
    <div className="space-y-4 p-5">
      <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/5 p-4">
        <div className="flex items-start gap-3">
          <ClipboardPaste size={18} className="mt-0.5 shrink-0 text-indigo-300" />
          <div>
            <p className="text-sm font-medium text-card-foreground">Paste a list to preview before saving</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Use one transaction per line, or paste CSV/TSV with headers such as Date, Amount, Category, Building, Unit, Tenant, and Description. Dates accept ISO, day/month/year, or month names; amounts accept Rs, PKR, ₨, $, and comma grouping.
            </p>
          </div>
        </div>
        <details className="mt-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer font-medium text-indigo-200">See an example</summary>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-background/70 p-3 text-[11px] leading-5">{kind === "expense"
            ? "Date,Amount,Category,Building,Unit,Description\n2026-12-01,5000,Electricity Bill,Building 1,101,Power bill"
            : "Date,Amount,Type,Building,Unit,Tenant,Description\n2026-12-01,10000,Rent,Building 1,101,Ali Khan,Monthly rent"}</pre>
        </details>
      </div>

      <div className="space-y-3">
        <label className="block text-sm font-medium text-card-foreground" htmlFor={`bulk-paste-${kind}`}>
          Pasted rows
        </label>
        <textarea
          id={`bulk-paste-${kind}`}
          value={rawText}
          onChange={(event) => {
            setRawText(event.target.value);
            if (preview) setPreview(null);
            setError("");
          }}
          rows={5}
          maxLength={30000}
          placeholder={kind === "expense"
            ? "Electricity bill, Rs. 5,000, Building 1, Unit 101, 01/12/2026"
            : "Rent from Ali Khan, Unit 101, Building 1, Rs. 10,000 on 01/12/2026"}
          className="w-full resize-y rounded-xl border border-border bg-input px-4 py-3 text-sm text-card-foreground outline-none placeholder:text-muted-foreground focus:border-indigo-500"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">Up to 250 rows · {rawText.length.toLocaleString()} / 30,000 characters</span>
          <button
            type="button"
            onClick={parsePaste}
            disabled={parsing || saving || !rawText.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {parsing ? <LoaderCircle size={16} className="animate-spin" /> : <WandSparkles size={16} />}
            {parsing ? "Parsing..." : "Parse & preview"}
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-400">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {preview && (
        <div className="space-y-4 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-card-foreground">Preview and edit</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {preview.summary?.parsed || 0} parsed · {preview.summary?.skipped || 0} skipped · {preview.summary?.needsReview || 0} need review · {preview.summary?.duplicateWarnings || 0} possible duplicates
              </p>
            </div>
            <button type="button" onClick={clearPreview} className="text-xs font-medium text-muted-foreground transition hover:text-foreground">
              Clear preview
            </button>
          </div>

          {!!preview.skippedItems?.length && (
            <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3">
              <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-amber-300">
                <AlertTriangle size={14} /> Skipped rows
              </p>
              <ul className="space-y-1 text-xs text-amber-100/80">
                {preview.skippedItems.map((item, index) => (
                  <li key={`${item.lineNumber}-${index}`}>
                    Line {item.lineNumber}: {item.reason} — <span className="break-all">{item.line}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!preview.records?.length && (
            <div className="rounded-xl border border-border bg-muted/50 p-4 text-sm text-muted-foreground">
              No rows had a usable amount. Check the skipped reasons above and try again.
            </div>
          )}

          <div className="max-h-[42vh] space-y-3 overflow-y-auto pr-1">
            {(preview.records || []).map((record, index) => {
              const currentBuilding = getSelectedBuilding(record);
              const roomOptions = getUnitOptions(record);
              const reviewIssues = getReviewIssues(record);
              const activeWarnings = (record.warnings || []).filter((warning) => warningStillApplies(warning, record));
              const presetCategory = kind === "expense" && EXPENSE_CATEGORIES.includes(record.category);
              const confidenceClass = record.confidence === "high"
                ? "bg-emerald-500/10 text-emerald-300"
                : record.confidence === "medium"
                  ? "bg-amber-500/10 text-amber-300"
                  : "bg-red-500/10 text-red-300";

              return (
                <article key={`${record.lineNumber}-${index}`} className={`rounded-xl border p-3 ${record.included === false ? "border-border/60 opacity-60" : reviewIssues.length ? "border-amber-500/25" : "border-border"}`}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={record.included !== false}
                        onChange={(event) => updateRecord(index, { included: event.target.checked })}
                        aria-label={`Include input line ${record.lineNumber}`}
                        className="h-4 w-4 rounded border-border bg-background text-indigo-500 focus:ring-indigo-500"
                      />
                      <span className="text-xs font-semibold text-card-foreground">Line {record.lineNumber}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${confidenceClass}`}>
                        {record.confidence || "low"} confidence
                      </span>
                      {record.duplicateWarning && (
                        <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">Possible duplicate</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreview((current) => {
                        const records = current.records.filter((_, recordIndex) => recordIndex !== index);
                        return {
                          ...current,
                          records,
                          summary: {
                            ...current.summary,
                            parsed: records.length,
                            needsReview: records.filter((item) => item.needsReview || getReviewIssues(item).length > 0).length,
                            duplicateWarnings: records.filter((item) => item.duplicateWarning).length,
                          },
                        };
                      })}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground transition hover:bg-red-500/10 hover:text-red-300"
                    >
                      <Trash2 size={13} /> Remove
                    </button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Date
                      <input
                        type="date"
                        value={record.date || ""}
                        onChange={(event) => updateRecord(index, { date: event.target.value, dateTouched: true })}
                        className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                      />
                    </label>
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Amount (Rs.)
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={record.amount ?? ""}
                        onChange={(event) => updateRecord(index, { amount: event.target.value })}
                        className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                      />
                    </label>

                    {kind === "expense" ? (
                      <div className="text-[11px] font-medium text-muted-foreground">
                        Expense category
                        <select
                          value={presetCategory ? record.category : "__custom"}
                          onChange={(event) => updateRecord(index, { category: event.target.value === "__custom" ? "" : event.target.value })}
                          className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                        >
                          {EXPENSE_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
                          <option value="__custom">Custom category…</option>
                        </select>
                        {!presetCategory && (
                          <input
                            value={record.category || ""}
                            onChange={(event) => updateRecord(index, { category: event.target.value })}
                            placeholder="Enter custom category"
                            className="mt-2 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                          />
                        )}
                      </div>
                    ) : (
                      <div className="text-[11px] font-medium text-muted-foreground">
                        Income type
                        <select
                          value={record.type || "Other"}
                          onChange={(event) => {
                            const type = event.target.value;
                            updateRecord(index, {
                              type,
                              category: type === "Rent" || type === "Security" ? type : (record.category === "Rent" || record.category === "Security" ? "Other" : record.category),
                              ...(type === "Rent" || type === "Security" ? { months: type === "Rent" ? (record.months || 1) : 1 } : {}),
                            });
                          }}
                          className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                        >
                          {INCOME_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                        </select>
                      </div>
                    )}

                    <label className="text-[11px] font-medium text-muted-foreground">
                      {kind === "expense" ? "Paid to" : "Source"}
                      <input
                        value={kind === "expense" ? (record.paidTo || "") : (record.source || "")}
                        onChange={(event) => updateRecord(index, kind === "expense" ? { paidTo: event.target.value } : { source: event.target.value })}
                        placeholder={kind === "expense" ? "Vendor / person" : "Payment source"}
                        className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                      />
                    </label>

                    {kind === "income" && record.type === "Other" && (
                      <label className="text-[11px] font-medium text-muted-foreground">
                        Custom income category
                        <input
                          value={record.category || ""}
                          onChange={(event) => updateRecord(index, { category: event.target.value })}
                          placeholder="e.g., Commission"
                          className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                        />
                      </label>
                    )}

                    <label className="text-[11px] font-medium text-muted-foreground sm:col-span-2">
                      Description
                      <input
                        value={record.description || ""}
                        onChange={(event) => updateRecord(index, { description: event.target.value })}
                        placeholder="Brief description"
                        className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                      />
                    </label>

                    {kind === "income" && record.type === "Rent" && (
                      <label className="text-[11px] font-medium text-muted-foreground">
                        Months paid
                        <input
                          type="number"
                          min="1"
                          max="120"
                          step="1"
                          value={record.months || 1}
                          onChange={(event) => updateRecord(index, { months: Number(event.target.value) })}
                          className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                        />
                      </label>
                    )}

                    <div className="text-[11px] font-medium text-muted-foreground sm:col-span-2">
                      Building
                      <select
                        value={record.buildingId || (record.buildingReviewedAsOverall || !record.needsReview ? "__overall" : "")}
                        onChange={(event) => {
                          const isOverall = event.target.value === "__overall";
                          const building = isOverall ? null : buildings.find((item) => String(getBuildingId(item)) === String(event.target.value));
                          updateRecord(index, {
                            buildingId: building ? String(getBuildingId(building)) : null,
                            buildingNo: building?.buildingNo || "",
                            buildingReviewedAsOverall: isOverall,
                            unitId: null,
                            unitNo: "",
                            tenantName: "",
                            shift: "24/7",
                          });
                        }}
                        className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                      >
                        <option value="">Select building</option>
                        <option value="__overall">General / Overall (no building)</option>
                        {buildings.map((building) => (
                          <option key={getBuildingId(building)} value={getBuildingId(building)}>
                            {building.buildingNo || building.name}{building.reference ? ` — ${building.reference}` : ""}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="text-[11px] font-medium text-muted-foreground sm:col-span-2">
                      Unit {kind === "income" && ["Rent", "Security"].includes(record.type) ? "(required)" : "(optional)"}
                      <select
                        value={record.unitId || ""}
                        disabled={!currentBuilding}
                        onChange={(event) => {
                          const room = roomOptions.find((item) => String(getRoomId(item)) === String(event.target.value));
                          updateRecord(index, {
                            unitId: room ? String(getRoomId(room)) : null,
                            unitNo: room?.unitNo || "",
                            tenantName: room?.tenant?.name || "",
                            shift: room?.shift || "24/7",
                          });
                        }}
                        className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500 disabled:opacity-50"
                      >
                        <option value="">Select unit</option>
                        {roomOptions.map((room) => (
                          <option key={getRoomId(room)} value={getRoomId(room)}>
                            {room.unitNo || room.roomNo} — {room.type || "Unit"}{room.tenant?.name ? ` · ${room.tenant.name}` : ""} ({room.status})
                          </option>
                        ))}
                      </select>
                      {record.tenantName && (
                        <p className="mt-1 text-[10px] text-muted-foreground">Tenant: {record.tenantName}</p>
                      )}
                    </div>

                    {kind === "expense" && record.category === "Salary" && (
                      <div className="text-[11px] font-medium text-muted-foreground sm:col-span-2">
                        Employee (required)
                        <select
                          value={record.employeeId || ""}
                          onChange={(event) => {
                            const employee = employees.find((item) => String(item._id || item.id) === String(event.target.value));
                            updateRecord(index, {
                              employeeId: employee ? String(employee._id || employee.id) : "",
                              employeeName: employee?.name || "",
                              fullSalary: employee?.salary || 0,
                            });
                          }}
                          className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                        >
                          <option value="">Select employee</option>
                          {employees.map((employee) => (
                            <option key={employee._id || employee.id} value={employee._id || employee.id}>
                              {employee.name}{employee.designation ? ` — ${employee.designation}` : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <label className="text-[11px] font-medium text-muted-foreground sm:col-span-2">
                      Remarks
                      <input
                        value={record.remarks || ""}
                        onChange={(event) => updateRecord(index, { remarks: event.target.value })}
                        placeholder="Optional payment note"
                        className="mt-1 w-full rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground outline-none focus:border-indigo-500"
                      />
                    </label>
                  </div>

                  {!!activeWarnings.length && (
                    <div className="mt-3 rounded-lg border border-amber-500/15 bg-amber-500/5 p-2.5 text-[11px] text-amber-100/80">
                      <p className="mb-1 flex items-center gap-1 font-semibold text-amber-300"><AlertTriangle size={12} /> Review</p>
                      <ul className="list-inside list-disc space-y-0.5">
                        {activeWarnings.map((warning, warningIndex) => <li key={warningIndex}>{warning}</li>)}
                      </ul>
                    </div>
                  )}
                  {!!reviewIssues.length && record.included !== false && (
                    <div className="mt-2 text-[11px] font-medium text-red-300">
                      {reviewIssues.join(" ")}
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <div className="text-xs text-muted-foreground">
              {selectedRecords.length} selected · Rs. {selectedRecords.reduce((sum, record) => sum + (Number(record.amount) || 0), 0).toLocaleString()}
              {preview.summary?.duplicateWarnings ? " · Possible duplicates will still be saved if confirmed." : ""}
            </div>
            <button
              type="button"
              onClick={saveSelected}
              disabled={saving || parsing || !selectedRecords.length || selectedRecords.some((record) => getReviewIssues(record).length > 0)}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? <LoaderCircle size={16} className="animate-spin" /> : <Check size={16} />}
              {saving ? "Saving..." : `Confirm & save ${selectedRecords.length}`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
