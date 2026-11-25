import type { FastifyInstance } from "fastify";
import { type Person, avatarColor, initialsOf } from "@vaeom/shared";
import { z } from "zod";
import { audit } from "./audit.js";
import { type Db, now } from "./db.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";
import { LOCAL_ADMIN_NAME, displayName } from "./users.js";

/** Colonnes nécessaires pour présenter une personne (pastille) : nom, initiales, couleur attribuée, photo. */
export const PERSON_COLS = "id, username, first_name, last_name, color_index, avatar_at, disabled_at";
type PersonRow = { id: number; username: string; first_name: string; last_name: string; color_index: number | null; avatar_at: string | null; disabled_at: string | null };

export const toPerson = (r: PersonRow): Person => {
  const name = displayName(r);
  const named = !!`${r.first_name}${r.last_name}`.trim();
  return {
    id: r.id,
    name,
    // Admin local sans nom : initiale de « Administrateur », jamais celles de son identifiant technique.
    initials: !named && name === LOCAL_ADMIN_NAME ? "A" : initialsOf(r.first_name, r.last_name, r.username),
    color: avatarColor(r.color_index ?? r.id),
    // URL versionnée : la photo change d'adresse quand elle change (mise en cache sûre côté navigateur).
    avatar: r.avatar_at && !r.disabled_at ? `/api/users/${r.id}/avatar?v=${encodeURIComponent(r.avatar_at)}` : null,
  };
};

/** Personnes par identifiant (une seule requête), pour les pastilles des tâches. */
export function peopleByIds(db: Db, ids: number[]): Map<number, Person> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return new Map();
  const rows = db.prepare(`SELECT ${PERSON_COLS} FROM users WHERE id IN (${uniq.map(() => "?").join(",")})`).all(...uniq) as PersonRow[];
  return new Map(rows.map((r) => [r.id, toPerson(r)]));
}

const MAX_BYTES = 150 * 1024;
const MIN_SIDE = 16;
const MAX_SIDE = 1024;
const AvatarInput = z.object({ data: z.string().max(210_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/, "Image PNG, JPEG ou WebP attendue") }).strict();

/**
 * Type et dimensions lus dans les octets eux-mêmes (signature du format), jamais dans ce que déclare le client.
 * Rend null si ce n'est pas une image PNG, JPEG ou WebP reconnaissable.
 */
export function sniffImage(b: Buffer): { type: "image/png" | "image/jpeg" | "image/webp"; w: number; h: number } | null {
  if (b.length >= 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && b.toString("latin1", 12, 16) === "IHDR") {
    return { type: "image/png", w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    // Segments JPEG jusqu'au premier « Start Of Frame » (C0–CF sauf C4, C8, CC), qui porte hauteur et largeur.
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1]!;
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: "image/jpeg", h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      if (len < 2) return null;
      i += 2 + len;
    }
    return null;
  }
  if (b.length >= 30 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const chunk = b.toString("latin1", 12, 16);
    if (chunk === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { type: "image/webp", w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (chunk === "VP8L" && b[20] === 0x2f) {
      const [b1, b2, b3, b4] = [b[21]!, b[22]!, b[23]!, b[24]!];
      return { type: "image/webp", w: 1 + (((b2 & 0x3f) << 8) | b1), h: 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6)) };
    }
    if (chunk === "VP8X") return { type: "image/webp", w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  }
  return null;
}

/** Vrai si le fichier s'arrête à la fin de l'image (PNG : bloc IEND ; JPEG : FFD9 ; WebP : taille RIFF exacte). */
export function endsCleanly(b: Buffer, type: string) {
  if (type === "image/png") return b.length >= 12 && b.toString("latin1", b.length - 8, b.length - 4) === "IEND";
  if (type === "image/jpeg") return b.length >= 2 && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;
  return b.length >= 12 && b.readUInt32LE(4) + 8 === b.length;
}
const uploadLimit = { max: 10, timeWindow: "1 minute" };

/** Photo de profil : chacun change ou retire la sienne ; toute personne connectée voit celles des autres (pastilles). */
export async function avatarRoutes(app: FastifyInstance, db: Db) {
  app.get("/api/auth/personne", async (req) => toPerson(db.prepare(`SELECT ${PERSON_COLS} FROM users WHERE id=?`).get(req.user!.id) as PersonRow));

  app.put("/api/auth/avatar", { bodyLimit: 256 * 1024, config: { rateLimit: uploadLimit } }, async (req) => {
    const { data } = parse(AvatarInput, req.body);
    const bytes = Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
    if (bytes.length > MAX_BYTES) throw new HttpError(400, `Image trop lourde : ${Math.round(MAX_BYTES / 1024)} Ko au plus`);
    const img = sniffImage(bytes);
    if (!img) throw new HttpError(400, "Ce fichier n'est pas une image PNG, JPEG ou WebP valide");
    if (!endsCleanly(bytes, img.type)) throw new HttpError(400, "Image incomplète ou suivie de données inattendues");
    if (img.w < MIN_SIDE || img.h < MIN_SIDE || img.w > MAX_SIDE || img.h > MAX_SIDE) throw new HttpError(400, `Image de ${MIN_SIDE} à ${MAX_SIDE} pixels de côté`);
    db.prepare("UPDATE users SET avatar=?, avatar_type=?, avatar_at=? WHERE id=?").run(bytes, img.type, now(), req.user!.id);
    audit(db, req, "profil.photo", `${img.type} ${img.w}×${img.h}`);
    return toPerson(db.prepare(`SELECT ${PERSON_COLS} FROM users WHERE id=?`).get(req.user!.id) as PersonRow);
  });

  app.delete("/api/auth/avatar", { config: { rateLimit: uploadLimit } }, async (req, reply) => {
    const r = db.prepare("UPDATE users SET avatar=NULL, avatar_type=NULL, avatar_at=NULL WHERE id=? AND avatar IS NOT NULL").run(req.user!.id);
    if (r.changes) audit(db, req, "profil.photo.retiree");
    return noContent(reply);
  });

  app.get("/api/users/:id/avatar", async (req, reply) => {
    const id = IdParam(req.params);
    const r = db.prepare("SELECT avatar, avatar_type FROM users WHERE id=? AND avatar IS NOT NULL AND disabled_at IS NULL").get(id) as { avatar: Uint8Array; avatar_type: string } | undefined;
    if (!r) throw new HttpError(404, "Pas de photo");
    // Servie comme image seulement : type fixé par le serveur, pas de reniflage, aucun script possible.
    return reply
      .header("Content-Type", r.avatar_type)
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "default-src 'none'; sandbox")
      .header("Content-Disposition", "inline")
      .header("Cache-Control", "private, max-age=86400")
      .send(Buffer.from(r.avatar));
  });
}
