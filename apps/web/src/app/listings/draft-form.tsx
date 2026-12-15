"use client";

import {
    useEffect,
    useRef,
    useState,
    useSyncExternalStore,
    useTransition,
    type ChangeEvent,
    type DragEvent,
    type FormEvent,
} from "react";
import {
    closestCenter,
    DndContext,
    DragOverlay,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
    type DragEndEvent,
    type DragStartEvent,
} from "@dnd-kit/core";
import {
    arrayMove,
    rectSortingStrategy,
    SortableContext,
    sortableKeyboardCoordinates,
    useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "cn";
import { Plus, X } from "lucide-react";
import {
    conditions,
    depopMaxPhotos,
    draftIdSchema,
    draftInput,
    draftInputFieldNames,
    draftInputSchema,
    emptyDraftInput,
    garmentTypeLabels,
    garmentTypes,
    maxPhotoBytes,
    maxPhotosPerListing,
    packageSizeLabels,
    packageSizes,
    photoMimeTypes,
    sizeLabels,
    sizeSystems,
    type DraftInput,
    type DraftSnapshot,
} from "@cents/contracts";
import {
    deleteListingPhoto,
    listListingPhotos,
    loadDraft,
    reorderListingPhotos,
    submitDraft,
    uploadListingPhoto,
} from "@/lib/api";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type EditorProps =
    | { mode: "create"; id: string }
    | { mode: "edit"; snapshot: DraftSnapshot };

type Feedback =
    | { kind: "idle" }
    | { kind: "created"; photoFailed?: boolean }
    | { kind: "saved" }
    | { kind: "conflict" }
    | { kind: "error"; message: string };

type EditorState = {
    id: string;
    values: Required<DraftInput>;
    baseline: Required<DraftInput>;
    feedback: Feedback;
};

type PhotoEntry =
    | { kind: "remote"; id: string; url: string }
    | { kind: "queued"; key: string; url: string; file: File };

const PLATFORMS = ["Depop", "Facebook Marketplace"] as const;
const NONE_OPTION = "__none__";
const ACCEPTED_TYPES: ReadonlySet<string> = new Set(photoMimeTypes);
const subscribeToHydration = () => () => {};

const sectionClass = "mt-7 border-0 border-t border-[#efefef] p-0 pt-7";
const headingClass = "m-0 font-mono text-[20px] font-bold tracking-[-0.025em] leading-[1.25]";
const fieldLabelClass = "text-[13px] leading-[1.35] font-semibold text-[#0a0a0a]";

function photoEntryKey(entry: PhotoEntry): string {
    return entry.kind === "remote" ? entry.id : entry.key;
}

function SortablePhotoTile({
    entry,
    index,
    disabled,
    onRemove,
}: {
    entry: PhotoEntry;
    index: number;
    disabled: boolean;
    onRemove: (entry: PhotoEntry) => void;
}) {
    const id = photoEntryKey(entry);
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id, disabled });
    const style = {
        transform: CSS.Transform.toString(transform),
        transition: transition ?? "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)",
    };

    return (
        <div
            ref={setNodeRef}
            style={style}
            data-slot="photo-tile"
            data-photo-id={id}
            aria-label={`Listing photo ${index + 1}, drag to reorder`}
            className={cn(
                "relative aspect-square touch-none select-none overflow-hidden rounded-[10px]",
                "border border-[#e5e5e5] bg-[#f4f4f5] cursor-grab active:cursor-grabbing",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ec4899]",
                isDragging && "z-10 border-[#171717] opacity-35",
            )}
            {...attributes}
            {...listeners}
        >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
                src={entry.url}
                alt={`Listing photo ${index + 1}`}
                draggable={false}
                className="pointer-events-none size-full object-cover"
            />
            {index === 0 ? (
                <span
                    className={cn(
                        "pointer-events-none absolute bottom-1.5 left-1.5 rounded-full",
                        "bg-[#ffd1e6] px-1.5 py-0.5 font-mono",
                        "text-[10px] font-semibold text-[#0a0a0a]",
                    )}
                >
                    cover
                </span>
            ) : null}
            <button
                type="button"
                data-slot="photo-remove"
                disabled={disabled}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                    event.stopPropagation();
                    onRemove(entry);
                }}
                aria-label={`Remove photo ${index + 1}`}
                className={cn(
                    "absolute top-1.5 right-1.5 grid size-[22px]",
                    "cursor-pointer place-items-center rounded-full",
                    "border border-[#e5e5e5] bg-white text-[#0a0a0a]",
                    "hover:border-[#171717]",
                )}
            >
                <X className="size-3" aria-hidden="true" />
            </button>
        </div>
    );
}

export function DraftForm(props: EditorProps) {
    const hydrated = useSyncExternalStore(
        subscribeToHydration,
        () => true,
        () => false,
    );
    const [editor, setEditor] = useState<EditorState>(() => {
        const values = props.mode === "create"
            ? emptyDraftInput
            : draftInput(props.snapshot.fields);
        return {
            id: props.mode === "create" ? props.id : props.snapshot.id,
            values,
            baseline: values,
            feedback: { kind: "idle" },
        };
    });
    const [photos, setPhotos] = useState<PhotoEntry[]>([]);
    const [photoError, setPhotoError] = useState(() => {
        if (typeof window === "undefined" || props.mode !== "edit") {
            return "";
        }
        return new URLSearchParams(window.location.search).get("photoError") === "1"
            ? "Draft saved, but some photos could not be uploaded. Try adding them again."
            : "";
    });
    const [photoBusy, setPhotoBusy] = useState(false);
    const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
    const [dragOverFiles, setDragOverFiles] = useState(false);
    const [platforms, setPlatforms] = useState<Set<string>>(() => new Set(["Depop"]));
    const [pending, startTransition] = useTransition();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );

    const disabled = !hydrated || pending || editor.feedback.kind === "created";
    const dirty = draftInputFieldNames.some(
        (key) => editor.values[key] !== editor.baseline[key],
    );

    useEffect(() => {
        if (props.mode !== "edit") {
            return;
        }
        if (new URLSearchParams(window.location.search).get("photoError") === "1") {
            window.history.replaceState(null, "", window.location.pathname);
        }
        let active = true;
        listListingPhotos(props.snapshot.id).then(({ photos: loaded }) => {
            if (active) {
                setPhotos(loaded.map((photo) => ({
                    kind: "remote",
                    id: photo.id,
                    url: photo.url,
                })));
            }
        }).catch(() => {
            // Photo storage may not be configured in all environments.
        });
        return () => {
            active = false;
        };
    }, [props]);

    useEffect(() => {
        if (!dirty) {
            return;
        }
        const warn = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [dirty]);

    useEffect(() => {
        if (editor.feedback.kind === "created") {
            const target = editor.feedback.photoFailed
                ? `/listings/${encodeURIComponent(editor.id)}?photoError=1`
                : "/listings";
            window.location.replace(target);
        }
    }, [editor.feedback, editor.id]);

    function change(name: keyof DraftInput, value: string) {
        setEditor((current) => ({
            ...current,
            values: { ...current.values, [name]: value },
            feedback: current.feedback.kind === "saved"
                ? { kind: "idle" }
                : current.feedback,
        }));
    }

    function togglePlatform(name: string, checked: boolean) {
        setPlatforms((current) => {
            const next = new Set(current);
            if (checked) {
                next.add(name);
            } else {
                next.delete(name);
            }
            return next;
        });
    }

    async function addFiles(list: FileList | File[]) {
        if (disabled || photoBusy || list.length === 0) {
            return;
        }
        setPhotoError("");
        const remaining = maxPhotosPerListing - photos.length;
        if (remaining <= 0) {
            setPhotoError(`A listing can have at most ${maxPhotosPerListing} photos.`);
            return;
        }
        const selected = Array.from(list).slice(0, remaining);
        for (const file of selected) {
            if (!ACCEPTED_TYPES.has(file.type) || file.size > maxPhotoBytes) {
                setPhotoError("Choose JPEG, PNG, or WebP photos up to 10 MB.");
                return;
            }
        }
        if (props.mode === "create") {
            const queued: PhotoEntry[] = selected.map((file) => ({
                kind: "queued",
                key: crypto.randomUUID(),
                url: URL.createObjectURL(file),
                file,
            }));
            setPhotos((current) => [...current, ...queued]);
            return;
        }
        setPhotoBusy(true);
        try {
            for (const file of selected) {
                const uploaded = await uploadListingPhoto(editor.id, file);
                setPhotos((current) => [
                    ...current,
                    { kind: "remote", id: uploaded.id, url: uploaded.url },
                ]);
            }
        } catch {
            setPhotoError("We could not upload that photo. Try again.");
        } finally {
            setPhotoBusy(false);
        }
    }

    function handleFiles(event: ChangeEvent<HTMLInputElement>) {
        const list = event.target.files;
        if (list && list.length > 0) {
            void addFiles(list);
        }
        event.target.value = "";
    }

    function handleFileDragOver(event: DragEvent<HTMLElement>) {
        if (!event.dataTransfer.types.includes("Files")) {
            return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        if (!dragOverFiles) {
            setDragOverFiles(true);
        }
    }

    function handleFileDragLeave(event: DragEvent<HTMLElement>) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragOverFiles(false);
        }
    }

    function handleFileDrop(event: DragEvent<HTMLElement>) {
        if (!event.dataTransfer.types.includes("Files")) {
            return;
        }
        event.preventDefault();
        setDragOverFiles(false);
        if (event.dataTransfer.files.length > 0) {
            void addFiles(event.dataTransfer.files);
        }
    }

    function handlePhotoDragStart(event: DragStartEvent) {
        setActivePhotoId(String(event.active.id));
    }

    async function handlePhotoDragEnd(event: DragEndEvent) {
        setActivePhotoId(null);
        const { active, over } = event;
        if (!over || active.id === over.id) {
            return;
        }
        const oldIndex = photos.findIndex((entry) => photoEntryKey(entry) === active.id);
        const newIndex = photos.findIndex((entry) => photoEntryKey(entry) === over.id);
        if (oldIndex < 0 || newIndex < 0) {
            return;
        }
        const previous = photos;
        const reordered = arrayMove(previous, oldIndex, newIndex);
        setPhotoError("");
        setPhotos(reordered);
        if (props.mode !== "edit") {
            return;
        }
        const remoteIds = reordered.flatMap((entry) =>
            entry.kind === "remote" ? [entry.id] : [],
        );
        if (remoteIds.length !== reordered.length) {
            return;
        }
        setPhotoBusy(true);
        try {
            const saved = await reorderListingPhotos(editor.id, remoteIds);
            setPhotos(saved.map((photo) => ({
                kind: "remote",
                id: photo.id,
                url: photo.url,
            })));
        } catch {
            setPhotos(previous);
            setPhotoError("We could not save the new photo order. Try again.");
        } finally {
            setPhotoBusy(false);
        }
    }

    async function removePhoto(entry: PhotoEntry) {
        setPhotoError("");
        if (entry.kind === "queued") {
            URL.revokeObjectURL(entry.url);
            setPhotos((current) => current.filter(
                (item) => !(item.kind === "queued" && item.key === entry.key),
            ));
            return;
        }
        setPhotoBusy(true);
        try {
            await deleteListingPhoto(editor.id, entry.id);
            setPhotos((current) => current.filter(
                (item) => !(item.kind === "remote" && item.id === entry.id),
            ));
        } catch {
            setPhotoError("We could not remove that photo. Try again.");
        } finally {
            setPhotoBusy(false);
        }
    }

    function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = event.currentTarget;
        startTransition(async () => {
            try {
                const rawFields = Object.fromEntries(
                    draftInputFieldNames.map((key) => [key, editor.values[key]]),
                );
                const fields = draftInputSchema.parse(rawFields);
                const idInput = new FormData(form).get("id");
                const id = draftIdSchema.parse(idInput);
                const result = await submitDraft(
                    props.mode === "create"
                        ? { mode: "create", id, fields }
                        : { mode: "edit", id, fields },
                );
                let photoFailed = false;
                if (result.kind === "created") {
                    const queued = photos.filter(
                        (item): item is Extract<PhotoEntry, { kind: "queued" }> =>
                            item.kind === "queued",
                    );
                    for (const item of queued) {
                        try {
                            await uploadListingPhoto(id, item.file);
                        } catch {
                            photoFailed = true;
                            break;
                        }
                    }
                }
                setEditor((current) => {
                    switch (result.kind) {
                        case "created":
                            return {
                                ...current,
                                baseline: current.values,
                                feedback: { kind: "created", photoFailed },
                            };
                        case "saved": {
                            const values = draftInput(result.snapshot.fields);
                            return {
                                ...current,
                                values,
                                baseline: values,
                                feedback: { kind: "saved" },
                            };
                        }
                        case "missing":
                            return {
                                ...current,
                                feedback: {
                                    kind: "error",
                                    message: "This draft is no longer available. "
                                        + "Your changes are still here.",
                                },
                            };
                        case "conflict":
                        case "error":
                            return { ...current, feedback: result };
                        default: {
                            const exhaustive: never = result;
                            return exhaustive;
                        }
                    }
                });
            } catch {
                setEditor((current) => ({
                    ...current,
                    feedback: {
                        kind: "error",
                        message: "We could not save this draft. "
                            + "Your changes are still here. Try again.",
                    },
                }));
            }
        });
    }

    function loadSaved() {
        const prompt = "Discard your unsaved changes and load the saved version?";
        if (dirty && !window.confirm(prompt)) {
            return;
        }
        startTransition(async () => {
            try {
                const result = await loadDraft(editor.id);
                if (result.kind === "loaded") {
                    const values = draftInput(result.snapshot.fields);
                    setEditor((current) => ({
                        ...current,
                        values,
                        baseline: values,
                        feedback: { kind: "idle" },
                    }));
                } else {
                    setEditor((current) => ({ ...current, feedback: result }));
                }
            } catch {
                setEditor((current) => ({
                    ...current,
                    feedback: {
                        kind: "error",
                        message: "We could not load this draft. "
                            + "Your changes are still here. Try again.",
                    },
                }));
            }
        });
    }

    const garmentValue = editor.values.garment_type || null;
    const sizeSystemValue = editor.values.size_system || null;
    const sizeLabelValue = editor.values.size_label || null;
    const conditionValue = editor.values.condition || null;
    const packageValue = editor.values.package_size || null;

    return (
        <form onSubmit={save} aria-busy={!hydrated || pending}>
            <input name="id" type="hidden" value={editor.id} />
            <input name="mode" type="hidden" value={props.mode} />

            <section
                className={sectionClass}
                onDragOver={handleFileDragOver}
                onDragLeave={handleFileDragLeave}
                onDrop={handleFileDrop}
            >
                <h2 className={headingClass}>Photos</h2>
                <p className="mt-[5px] mb-[18px] text-[13.5px] text-[#71717a]">
                    Upload up to {maxPhotosPerListing} photos. Drag tiles to reorder; the first
                    photo is your cover.
                </p>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept={photoMimeTypes.join(",")}
                    multiple
                    className="hidden"
                    disabled={disabled || photoBusy}
                    onChange={handleFiles}
                />

                {photos.length === 0 ? (
                    <button
                        type="button"
                        data-slot="photo-drop"
                        disabled={disabled || photoBusy}
                        onClick={() => fileInputRef.current?.click()}
                        className={cn(
                            "flex h-[120px] w-full cursor-pointer flex-col items-center",
                            "justify-center gap-1.5 rounded-[12px] border border-dashed",
                            "border-[#d4d4d8] bg-[#f1f2f4] text-[#52525b]",
                            "transition-[border-color,background-color,box-shadow]",
                            "hover:border-[#171717] hover:bg-[#fdfafb]",
                            "hover:text-[#0a0a0a] hover:shadow-[3px_3px_0_#ffd1e6]",
                            "disabled:cursor-not-allowed disabled:opacity-50",
                            dragOverFiles
                                && "border-[#171717] bg-[#fdfafb] text-[#0a0a0a] "
                                + "shadow-[3px_3px_0_#ffd1e6]",
                        )}
                    >
                        <Plus className="size-6" aria-hidden="true" />
                        <span className="font-mono text-[11.5px] text-[#71717a]">
                            {photoBusy
                                ? "Uploading…"
                                : dragOverFiles
                                    ? "Drop photos to upload"
                                    : "Click or drag photos here"}
                        </span>
                    </button>
                ) : (
                    <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragStart={handlePhotoDragStart}
                        onDragEnd={handlePhotoDragEnd}
                        onDragCancel={() => setActivePhotoId(null)}
                    >
                        <SortableContext
                            items={photos.map(photoEntryKey)}
                            strategy={rectSortingStrategy}
                        >
                            <div
                                data-slot="photo-grid"
                                className={cn(
                                    "grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2.5",
                                    "rounded-[12px] transition-shadow",
                                    dragOverFiles && "ring-2 ring-[#ec4899] ring-offset-2",
                                )}
                            >
                                {photos.map((entry, index) => (
                                    <SortablePhotoTile
                                        key={photoEntryKey(entry)}
                                        entry={entry}
                                        index={index}
                                        disabled={disabled || photoBusy}
                                        onRemove={removePhoto}
                                    />
                                ))}
                                {photos.length < maxPhotosPerListing ? (
                                    <button
                                        type="button"
                                        data-slot="photo-add"
                                        disabled={disabled || photoBusy}
                                        onClick={() => fileInputRef.current?.click()}
                                        aria-label="Add photo"
                                        className={cn(
                                            "grid aspect-square cursor-pointer place-items-center",
                                            "rounded-[10px] border border-dashed border-[#d4d4d8]",
                                            "bg-[#f4f4f6] text-[#52525b] transition-all",
                                            "hover:border-[#171717] hover:text-[#0a0a0a]",
                                            "hover:shadow-[2px_2px_0_#ffd1e6]",
                                            "disabled:cursor-not-allowed disabled:opacity-50",
                                            dragOverFiles
                                                && "border-[#171717] bg-[#fdfafb] text-[#0a0a0a] "
                                                + "shadow-[2px_2px_0_#ffd1e6]",
                                        )}
                                    >
                                        <Plus className="size-5" aria-hidden="true" />
                                    </button>
                                ) : null}
                            </div>
                        </SortableContext>
                        <DragOverlay>
                            {activePhotoId ? (() => {
                                const entry = photos.find(
                                    (item) => photoEntryKey(item) === activePhotoId,
                                );
                                if (!entry) {
                                    return null;
                                }
                                return (
                                    <div
                                        className={cn(
                                            "aspect-square size-[104px] scale-[1.04]",
                                            "overflow-hidden rounded-[10px] border",
                                            "border-[#171717] bg-[#f4f4f5]",
                                            "shadow-[4px_4px_0_#ffd1e6] cursor-grabbing",
                                        )}
                                    >
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img
                                            src={entry.url}
                                            alt=""
                                            draggable={false}
                                            className="size-full object-cover"
                                        />
                                    </div>
                                );
                            })() : null}
                        </DragOverlay>
                    </DndContext>
                )}
                {photos.length > depopMaxPhotos ? (
                    <p
                        role="status"
                        className="mt-2.5 mb-0 font-mono text-[11.5px] text-[#52525b]"
                    >
                        Depop uses the first {depopMaxPhotos} photos. Put your top{" "}
                        {depopMaxPhotos} first.
                    </p>
                ) : null}
                {photoError ? (
                    <p role="alert" className="mt-2 mb-0 text-xs font-medium text-destructive">
                        {photoError}
                    </p>
                ) : null}
            </section>

            <fieldset disabled={disabled} className={sectionClass}>
                <legend className="sr-only">Item Details</legend>
                <h2 className={cn(headingClass, "mb-4")}>Item Details</h2>
                <div className="grid gap-4">
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="title" className={fieldLabelClass}>Title</Label>
                        <Input
                            autoComplete="off"
                            id="title"
                            name="title"
                            placeholder="e.g. Nike ACG Jacket"
                            value={editor.values.title}
                            onChange={(event) => change("title", event.target.value)}
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="description" className={fieldLabelClass}>
                            Description
                        </Label>
                        <Textarea
                            id="description"
                            name="description"
                            rows={4}
                            placeholder={
                                "Describe the item, condition, size, and any other details..."
                            }
                            value={editor.values.description}
                            onChange={(event) => change("description", event.target.value)}
                        />
                    </div>
                </div>
            </fieldset>

            <fieldset disabled={disabled} className={sectionClass}>
                <legend className="sr-only">Product Info</legend>
                <h2 className={cn(headingClass, "mb-4")}>Product Info</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="garment_type" className={fieldLabelClass}>Category</Label>
                        <Select
                            value={garmentValue}
                            onValueChange={(value) => change("garment_type", value ?? "")}
                            disabled={disabled}
                        >
                            <SelectTrigger id="garment_type" aria-label="Category">
                                <SelectValue placeholder="Select a category">
                                    {garmentValue
                                        ? garmentTypeLabels[
                                            garmentValue as keyof typeof garmentTypeLabels
                                        ]
                                        : null}
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                                {garmentTypes.map((value) => (
                                    <SelectItem key={value} value={value}>
                                        {garmentTypeLabels[value]}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="brand" className={fieldLabelClass}>Brand</Label>
                        <Input
                            id="brand"
                            name="brand"
                            placeholder="e.g. Nike ACG"
                            value={editor.values.brand}
                            onChange={(event) => change("brand", event.target.value)}
                        />
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="size_system" className={fieldLabelClass}>
                            Size System
                        </Label>
                        <Select
                            value={sizeSystemValue}
                            onValueChange={(value) => change("size_system", value ?? "")}
                            disabled={disabled}
                        >
                            <SelectTrigger id="size_system" aria-label="Size System">
                                <SelectValue placeholder="Select size system" />
                            </SelectTrigger>
                            <SelectContent>
                                {sizeSystems.map((value) => (
                                    <SelectItem key={value} value={value}>
                                        {value}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="size_label" className={fieldLabelClass}>Size</Label>
                        <Select
                            value={sizeLabelValue}
                            onValueChange={(value) => change("size_label", value ?? "")}
                            disabled={disabled}
                        >
                            <SelectTrigger id="size_label" aria-label="Size">
                                <SelectValue placeholder="Select a size" />
                            </SelectTrigger>
                            <SelectContent>
                                {sizeLabels.map((value) => (
                                    <SelectItem key={value} value={value}>
                                        {value}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="condition" className={fieldLabelClass}>Condition</Label>
                        <Select
                            value={conditionValue}
                            onValueChange={(value) => change("condition", value ?? "")}
                            disabled={disabled}
                        >
                            <SelectTrigger id="condition" aria-label="Condition">
                                <SelectValue placeholder="Select condition" />
                            </SelectTrigger>
                            <SelectContent>
                                {conditions.map((value) => (
                                    <SelectItem key={value} value={value}>
                                        {value}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="price_usd" className={fieldLabelClass}>Price</Label>
                        <div className="relative">
                            <span
                                aria-hidden="true"
                                className={cn(
                                    "pointer-events-none absolute top-1/2 left-3",
                                    "-translate-y-1/2 font-mono text-[13.5px] font-semibold",
                                    "text-[#52525b]",
                                )}
                            >
                                $
                            </span>
                            <Input
                                id="price_usd"
                                name="price_usd"
                                inputMode="decimal"
                                placeholder="0.00"
                                value={editor.values.price_usd}
                                onChange={(event) => change("price_usd", event.target.value)}
                                className="pl-7 font-mono"
                            />
                        </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="package_size" className={fieldLabelClass}>
                            Package Size
                        </Label>
                        <Select
                            value={packageValue}
                            onValueChange={(value) =>
                                change("package_size", !value || value === NONE_OPTION ? "" : value)
                            }
                            disabled={disabled}
                        >
                            <SelectTrigger id="package_size" aria-label="Package Size">
                                <SelectValue placeholder="Select package size">
                                    {packageValue
                                        ? packageSizeLabels[
                                            packageValue as keyof typeof packageSizeLabels
                                        ]
                                        : null}
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value={NONE_OPTION}>Not specified</SelectItem>
                                {packageSizes.map((value) => (
                                    <SelectItem key={value} value={value}>
                                        {packageSizeLabels[value]}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                </div>
            </fieldset>

            <section className={sectionClass}>
                <h2 className={headingClass}>Platforms</h2>
                <p className="mt-[5px] mb-[18px] text-[13.5px] text-[#71717a]">
                    Choose where to publish this listing.
                </p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {PLATFORMS.map((platform) => {
                        const checked = platforms.has(platform);
                        return (
                            <label
                                key={platform}
                                className={cn(
                                    "flex cursor-pointer items-center gap-[9px] rounded-[10px]",
                                    "border px-3 py-2.5 text-[13.5px] font-medium select-none",
                                    "transition-[border-color,box-shadow]",
                                    checked
                                        ? "border-[#171717] bg-white shadow-[2px_2px_0_#ffd1e6]"
                                        : "border-[#e5e5e5] bg-white hover:border-[#a1a1aa]",
                                )}
                            >
                                <Checkbox
                                    checked={checked}
                                    onCheckedChange={(value) => togglePlatform(platform, value)}
                                />
                                <span>{platform}</span>
                            </label>
                        );
                    })}
                </div>
            </section>

            {editor.feedback.kind === "error" ? (
                <p
                    className={cn(
                        "error-message mt-6 mb-0 rounded-[9px] border border-[#e1b5b5]",
                        "bg-[#fff2f2] px-3.5 py-2.5 text-sm text-[#9e2f2f]",
                    )}
                    role="alert"
                >
                    {editor.feedback.message}
                </p>
            ) : null}

            {editor.feedback.kind === "conflict" ? (
                <p
                    className={cn(
                        "error-message mt-6 mb-0 rounded-[9px] border border-[#e1b5b5]",
                        "bg-[#fff2f2] px-3.5 py-2.5 text-sm text-[#9e2f2f]",
                    )}
                    role="alert"
                >
                    This draft already has a saved version with different details.
                    Your changes are still here. Open the saved draft to continue.
                </p>
            ) : null}

            <div
                className={cn(
                    "mt-7 flex flex-wrap items-center justify-between gap-3",
                    "border-t border-[#efefef] pt-[22px]",
                )}
            >
                <p role="status" className="m-0 font-mono text-xs text-[#71717a]">
                    {!hydrated
                        ? "Loading editor…"
                        : pending
                            ? "Saving or loading draft…"
                            : editor.feedback.kind === "saved"
                                ? "Draft saved."
                                : dirty
                                    ? "Unsaved changes"
                                    : "No unsaved changes"}
                </p>

                <div className="flex flex-wrap items-center gap-2.5">
                    {props.mode === "edit" ? (
                        <Button
                            variant="ghost"
                            size="sm"
                            disabled={disabled}
                            type="button"
                            onClick={loadSaved}
                        >
                            Load saved version
                        </Button>
                    ) : editor.feedback.kind === "conflict" ? (
                        <a
                            href={`/listings/${editor.id}`}
                            className={cn(buttonVariants({ variant: "outline" }), "no-underline")}
                        >
                            Open saved draft
                        </a>
                    ) : null}
                    <a
                        href="/listings"
                        className={cn(
                            buttonVariants({ variant: "outline", size: "lg" }),
                            "font-mono text-[13px] font-semibold text-muted-foreground",
                            "no-underline hover:text-foreground",
                        )}
                    >
                        Cancel
                    </a>
                    <Button
                        variant="outline"
                        size="lg"
                        disabled={disabled}
                        type="submit"
                        className="font-mono text-[13px] font-semibold"
                    >
                        {pending ? "Saving…" : "Save Draft"}
                    </Button>
                    <Button
                        variant="default"
                        size="lg"
                        disabled
                        type="button"
                        title="Marketplace publishing coming soon"
                    >
                        Publish Listing
                    </Button>
                </div>
            </div>
        </form>
    );
}
