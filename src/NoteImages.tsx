import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ImageRef } from "./api";
import { Icon } from "./icons";
import { imageFiles, useImage } from "./images";

function Picture({ image, onOpen, onRemove }: { image: ImageRef; onOpen: () => void; onRemove: () => void }) {
  const url = useImage(image.id);
  return (
    <figure style={{ aspectRatio: image.w && image.h ? `${image.w} / ${image.h}` : "4 / 3" }}>
      {url ? (
        <button className="open" onClick={onOpen} title="Ver más grande" aria-label="Ver la imagen más grande">
          <img src={url} alt="" draggable={false} />
        </button>
      ) : (
        <span className="wait">{url === null && "Llegará cuando se sincronice"}</span>
      )}
      <button className="x" onClick={onRemove} title="Quitar imagen" aria-label="Quitar imagen">
        {Icon.close}
      </button>
    </figure>
  );
}

function Viewer({ images, index, onIndex, onClose }: { images: ImageRef[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const url = useImage(images[index].id);
  useEffect(() => ref.current?.showModal(), []);
  const move = (d: number) => onIndex((index + d + images.length) % images.length);
  return (
    <dialog
      className="viewer"
      ref={ref}
      aria-label="Imagen"
      onClose={onClose}
      onClick={() => ref.current?.close()}
      onKeyDown={(e) => {
        if (images.length > 1 && (e.key === "ArrowRight" || e.key === "ArrowLeft")) move(e.key === "ArrowRight" ? 1 : -1);
      }}
    >
      {url && <img src={url} alt="" />}
      {images.length > 1 && (
        <span className="pos" onClick={(e) => e.stopPropagation()}>
          <button onClick={() => move(-1)} aria-label="Anterior">{Icon.chevron("left")}</button>
          {index + 1} de {images.length}
          <button onClick={() => move(1)} aria-label="Siguiente">{Icon.chevron("right")}</button>
        </span>
      )}
      <button className="close" aria-label="Cerrar" title="Cerrar (Esc)">{Icon.close}</button>
    </dialog>
  );
}

/** Imágenes de la nota, bajo el texto. */
export function NoteImages({ images, onChange }: { images: ImageRef[]; onChange: (images: ImageRef[]) => void }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!images.length) return null;
  return (
    <div className={`note-imgs${images.length === 1 ? " one" : ""}`}>
      {images.map((image, i) => (
        <Picture key={image.id} image={image} onOpen={() => setOpen(i)} onRemove={() => onChange(images.filter((x) => x.id !== image.id))} />
      ))}
      {open !== null && images[open] && <Viewer images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Primera imagen, en la ficha. */
export function CardImage({ images }: { images: ImageRef[] }) {
  const url = useImage(images[0].id);
  if (!url) return null;
  return (
    <span className="card-img">
      <img src={url} alt="" draggable={false} />
      {images.length > 1 && <i>+{images.length - 1}</i>}
    </span>
  );
}

/** Elegir imágenes del equipo. `onPicking` avisa mientras el cuadro de Windows está abierto. */
export function ImageButton({ className, children, onFiles, onPicking }: {
  className?: string;
  children: ReactNode;
  onFiles: (files: File[]) => void;
  onPicking?: (open: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const picking = useRef(onPicking);
  picking.current = onPicking;
  // React no conoce el evento `cancel` de este campo.
  useEffect(() => {
    const el = input.current;
    const done = () => picking.current?.(false);
    el?.addEventListener("cancel", done);
    return () => {
      el?.removeEventListener("cancel", done);
      done();
    };
  }, []);
  return (
    <>
      <button
        className={className}
        title="Agregar imágenes (también con Ctrl+V o arrastrándolas)"
        onClick={() => {
          onPicking?.(true);
          input.current?.click();
        }}
      >
        {children}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        onChange={(e) => {
          onPicking?.(false);
          const files = imageFiles(e.target.files);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}
