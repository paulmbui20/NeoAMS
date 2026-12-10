// tests/uploads.test.ts
// Image upload: the type is decided by the bytes, never by the headers.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  assignStaff,
  createTestCtx,
  createUser,
  seedProperty,
  signIn,
  type TestCtx,
} from "./helpers";
import { createContainer } from "../src/container";
import { detectImage } from "../src/core/uploads";

/** Tiny structurally valid PNG container fixture. CRC is omitted by the
 * structural validator, but every chunk length and boundary is accurate. */
function pngChunk(kind: string, data: number[]): number[] {
  const length = data.length;
  return [
    length >>> 24,
    length >>> 16,
    length >>> 8,
    length,
    ...kind.split("").map((c) => c.charCodeAt(0)),
    ...data,
    0,
    0,
    0,
    0,
  ];
}
const PNG_BYTES = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  ...pngChunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]),
  ...pngChunk("IDAT", [0]),
  ...pngChunk("IEND", []),
]);

/** Minimal framed JPEG fixture (SOF + SOS + EOI). */
const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xc0, 0, 2, 0xff, 0xda, 0, 2, 0xff, 0xd9,
]);

/** Minimal RIFF/WEBP container with an image chunk. */
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 12, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
  0x20, 0, 0, 0, 0,
]);

/** A PDF, which must never be accepted as an image. */
const PDF_BYTES = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3,
]);

/** Build a multipart body by hand so the bytes are exact. */
function multipart(
  bytes: Uint8Array,
  filename: string,
  contentType: string,
  field = "file",
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = "----neoamsTestBoundary7d3f";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    "utf8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    payload: Buffer.concat([head, Buffer.from(bytes), tail]),
    headers: {
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
  };
}

describe("image detection", () => {
  it("recognises a PNG", () => {
    expect(detectImage(PNG_BYTES)?.mime).toBe("image/png");
    expect(detectImage(PNG_BYTES)?.ext).toBe(".png");
  });

  it("recognises a JPEG", () => {
    expect(detectImage(JPEG_BYTES)?.mime).toBe("image/jpeg");
    expect(detectImage(JPEG_BYTES)?.ext).toBe(".jpg");
  });

  it("recognises a WebP", () => {
    expect(detectImage(WEBP_BYTES)?.mime).toBe("image/webp");
    expect(detectImage(WEBP_BYTES)?.ext).toBe(".webp");
  });

  it("rejects a PDF", () => {
    expect(detectImage(PDF_BYTES)).toBeNull();
  });

  it("rejects an empty buffer", () => {
    expect(detectImage(new Uint8Array([]))).toBeNull();
  });

  it("rejects a truncated header", () => {
    expect(detectImage(new Uint8Array([0x89, 0x50]))).toBeNull();
  });
});

describe("uploads", () => {
  let ctx: TestCtx;
  let cookie: string;
  let propertyId: number;
  let otherPropertyId: number;
  let otherRoomTypeId: number;
  let otherCookie: string;
  let roomTypeId: number;

  beforeAll(async () => {
    ctx = createTestCtx();
    const seeded = seedProperty(ctx, "Image Lodge");
    propertyId = seeded.property.id;
    roomTypeId = seeded.roomType.id;
    const otherSeeded = seedProperty(ctx, "Other Image Lodge");
    otherPropertyId = otherSeeded.property.id;
    otherRoomTypeId = otherSeeded.roomType.id;
    const user = await createUser(ctx, {
      email: "uploader@example.com",
      password: "Test1234#!",
    });
    const otherUser = await createUser(ctx, {
      email: "other-uploader@example.com",
      password: "Test1234#!",
    });
    expect(user.id).toBeString();
    assignStaff(ctx, propertyId, user.id, "owner");
    assignStaff(ctx, otherPropertyId, otherUser.id, "owner");
    cookie = await signIn(ctx, "uploader@example.com");
    otherCookie = await signIn(ctx, "other-uploader@example.com");
  });

  afterAll(async () => {
    await ctx.close();
  });

  it("needs a session", async () => {
    const { payload, headers } = multipart(PNG_BYTES, "a.png", "image/png");
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers,
      payload,
    });
    expect(res.statusCode).toBe(401);
  });

  it("isolates upload ownership while keeping image URLs public", async () => {
    const { payload, headers } = multipart(PNG_BYTES, "other.png", "image/png");
    const uploaded = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${otherPropertyId}/uploads`,
      headers: { ...headers, cookie: otherCookie },
      payload,
    });
    expect(uploaded.statusCode).toBe(201);
    const { filename, url } = uploaded.json();

    const unownedCrossPropertyDelete = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${filename}`,
      headers: { cookie },
    });
    expect(unownedCrossPropertyDelete.statusCode).toBe(404);

    const publicImage = await ctx.app.inject({
      method: "GET",
      url: `/api/v1${url}`,
    });
    expect(publicImage.statusCode).toBe(200);

    const crossPropertyAttach = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/images`,
      headers: { cookie, "content-type": "application/json" },
      payload: { imageUrl: url },
    });
    expect(crossPropertyAttach.statusCode).toBe(404);

    const crossPropertyRoomAttach = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/room-types/${roomTypeId}/images`,
      headers: { cookie, "content-type": "application/json" },
      payload: { imageUrl: url },
    });
    expect(crossPropertyRoomAttach.statusCode).toBe(404);

    const otherPropertyOwnAttach = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${otherPropertyId}/room-types/${otherRoomTypeId}/images`,
      headers: { cookie: otherCookie, "content-type": "application/json" },
      payload: { imageUrl: url },
    });
    expect(otherPropertyOwnAttach.statusCode).toBe(201);

    const crossPropertyDelete = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${otherPropertyId}/uploads/${filename}`,
      headers: { cookie },
    });
    expect(crossPropertyDelete.statusCode).toBe(403);

    const deletedByOwner = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${otherPropertyId}/uploads/${filename}`,
      headers: { cookie: otherCookie },
    });
    expect(deletedByOwner.statusCode).toBe(409);

    const detached = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${otherPropertyId}/room-types/${otherRoomTypeId}/images/${otherPropertyOwnAttach.json().id}`,
      headers: { cookie: otherCookie },
    });
    expect(detached.statusCode).toBe(200);
    const cleanedUp = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/uploads/${filename}`,
    });
    expect(cleanedUp.statusCode).toBe(404);
  });

  it("stores a PNG under a random name", async () => {
    const { payload, headers } = multipart(
      PNG_BYTES,
      "holiday.png",
      "image/png",
    );
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.mimeType).toBe("image/png");
    expect(body.filename).toMatch(/^[a-f0-9-]+\.png$/);
    // The client's filename is not used.
    expect(body.filename).not.toContain("holiday");
    expect(body.url).toBe(`/uploads/${body.filename}`);
    const cleanup = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${body.filename}`,
      headers: { cookie },
    });
    expect(cleanup.statusCode).toBe(204);
  });

  it("deletes uploaded files only after all image references are removed", async () => {
    const { payload, headers } = multipart(
      PNG_BYTES,
      "shared.png",
      "image/png",
    );
    const uploaded = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    expect(uploaded.statusCode).toBe(201);
    const { filename, url } = uploaded.json();
    ctx.services.catalog.recordPropertyUpload(otherPropertyId, filename);

    const propertyImage = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/images`,
      headers: { cookie, "content-type": "application/json" },
      payload: { imageUrl: url, altText: "Property", isPrimary: true },
    });
    expect(propertyImage.statusCode).toBe(201);

    const roomTypeImage = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/room-types/${roomTypeId}/images`,
      headers: { cookie, "content-type": "application/json" },
      payload: { imageUrl: url, altText: "Room type" },
    });
    expect(roomTypeImage.statusCode).toBe(201);

    const inUse = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${filename}`,
      headers: { cookie },
    });
    expect(inUse.statusCode).toBe(409);
    expect(inUse.json().error.code).toBe("IMAGE_IN_USE");

    const listed = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propertyId}/images`,
      headers: { cookie },
    });
    expect(listed.json().data).toHaveLength(1);

    const updated = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/properties/${propertyId}/images/${propertyImage.json().id}`,
      headers: { cookie, "content-type": "application/json" },
      payload: { altText: "Updated property image" },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().altText).toBe("Updated property image");

    const deletedPropertyImage = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/images/${propertyImage.json().id}`,
      headers: { cookie },
    });
    expect(deletedPropertyImage.statusCode).toBe(200);
    const stillReferenced = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/uploads/${filename}`,
    });
    expect(stillReferenced.statusCode).toBe(200);

    const deletedRoomTypeImage = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/room-types/${roomTypeId}/images/${roomTypeImage.json().id}`,
      headers: { cookie },
    });
    expect(deletedRoomTypeImage.statusCode).toBe(200);
    const removed = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/uploads/${filename}`,
    });
    expect(removed.statusCode).toBe(200);
    expect(
      ctx.services.catalog.ownsPropertyUpload(otherPropertyId, filename),
    ).toBe(true);

    const deletedByOtherOwner = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${otherPropertyId}/uploads/${filename}`,
      headers: { cookie: otherCookie },
    });
    expect(deletedByOtherOwner.statusCode).toBe(204);
    const deletedAfterFinalOwner = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/uploads/${filename}`,
    });
    expect(deletedAfterFinalOwner.statusCode).toBe(404);
  });

  it("does not write image bytes if ownership reservation fails", async () => {
    const { payload, headers } = multipart(
      PNG_BYTES,
      "reservation.png",
      "image/png",
    );
    const catalog = ctx.services.catalog;
    const storage = ctx.container.storage;
    const originalRecord = catalog.recordPropertyUpload;
    const originalSave = storage.save;
    let saveAttempted = false;
    catalog.recordPropertyUpload = () => {
      throw new Error("database unavailable");
    };
    storage.save = async () => {
      saveAttempted = true;
      throw new Error("unexpected storage write");
    };
    try {
      const response = await ctx.app.inject({
        method: "POST",
        url: `/api/v1/properties/${propertyId}/uploads`,
        headers: { ...headers, cookie },
        payload,
      });
      expect(response.statusCode).toBe(500);
    } finally {
      catalog.recordPropertyUpload = originalRecord;
      storage.save = originalSave;
    }
    expect(saveAttempted).toBe(false);
  });

  it("lists a pending upload for recovery after write and unlink failures", async () => {
    const { payload, headers } = multipart(
      PNG_BYTES,
      "pending.png",
      "image/png",
    );
    const storage = ctx.container.storage;
    const originalSave = storage.save.bind(storage);
    const originalDelete = storage.delete;
    let filename = "";
    storage.save = async (buffer, image, requestedFilename) => {
      filename = requestedFilename;
      await originalSave(buffer, image, requestedFilename);
      throw new Error("storage write failed after writing");
    };
    storage.delete = async () => {
      throw new Error("storage cleanup unavailable");
    };
    try {
      const response = await ctx.app.inject({
        method: "POST",
        url: `/api/v1/properties/${propertyId}/uploads`,
        headers: { ...headers, cookie },
        payload,
      });
      expect(response.statusCode).toBe(500);
    } finally {
      storage.save = originalSave;
      storage.delete = originalDelete;
    }

    const listed = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { cookie },
    });
    expect(listed.statusCode).toBe(200);
    expect(
      listed
        .json()
        .data.find(
          (upload: { filename: string }) => upload.filename === filename,
        )?.isReady,
    ).toBe(false);
    const pendingPropertyAttachment = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/images`,
      headers: { cookie, "content-type": "application/json" },
      payload: { imageUrl: `/uploads/${filename}` },
    });
    expect(pendingPropertyAttachment.statusCode).toBe(404);
    const pendingRoomTypeAttachment = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/room-types/${roomTypeId}/images`,
      headers: { cookie, "content-type": "application/json" },
      payload: { imageUrl: `/uploads/${filename}` },
    });
    expect(pendingRoomTypeAttachment.statusCode).toBe(404);

    const retriedDelete = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${filename}`,
      headers: { cookie },
    });
    expect(retriedDelete.statusCode).toBe(204);
  });

  it("blocks live-write deletion and recovers interrupted uploads on restart", async () => {
    const { payload, headers } = multipart(
      PNG_BYTES,
      "active.png",
      "image/png",
    );
    const storage = ctx.container.storage;
    const originalSave = storage.save.bind(storage);
    let startStorageWrite!: () => void;
    const storageWriteStarted = new Promise<void>((resolve) => {
      startStorageWrite = resolve;
    });
    let finishStorageWrite!: () => void;
    const storageWriteGate = new Promise<void>((resolve) => {
      finishStorageWrite = resolve;
    });
    let filename = "";
    storage.save = async (buffer, image, requestedFilename) => {
      filename = requestedFilename;
      startStorageWrite();
      await storageWriteGate;
      return originalSave(buffer, image, requestedFilename);
    };

    const uploadRequest = ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    try {
      await storageWriteStarted;
      const duringWrite = await ctx.app.inject({
        method: "GET",
        url: `/api/v1/properties/${propertyId}/uploads`,
        headers: { cookie },
      });
      const upload = duringWrite
        .json()
        .data.find((item: { filename: string }) => item.filename === filename);
      expect(upload.isUploading).toBe(true);

      const prematureDelete = await ctx.app.inject({
        method: "DELETE",
        url: `/api/v1/properties/${propertyId}/uploads/${filename}`,
        headers: { cookie },
      });
      expect(prematureDelete.statusCode).toBe(409);
      expect(prematureDelete.json().error.code).toBe("UPLOAD_IN_PROGRESS");

      finishStorageWrite();
      const completed = await uploadRequest;
      expect(completed.statusCode).toBe(201);
    } finally {
      finishStorageWrite();
      storage.save = originalSave;
    }

    const cleanup = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${filename}`,
      headers: { cookie },
    });
    expect(cleanup.statusCode).toBe(204);

    const interruptedFilename = "00000000-0000-0000-0000-000000000001.png";
    ctx.services.catalog.recordPropertyUpload(
      propertyId,
      interruptedFilename,
      false,
      true,
    );
    expect(
      ctx.services.catalog.isPropertyUploadInProgress(
        propertyId,
        interruptedFilename,
      ),
    ).toBe(true);
    createContainer(ctx.env, ctx.db);
    expect(
      ctx.services.catalog.isPropertyUploadInProgress(
        propertyId,
        interruptedFilename,
      ),
    ).toBe(false);
    const recoverInterrupted = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${interruptedFilename}`,
      headers: { cookie },
    });
    expect(recoverInterrupted.statusCode).toBe(204);
  });

  it("preserves upload ownership when storage deletion fails", async () => {
    const { payload, headers } = multipart(PNG_BYTES, "retry.png", "image/png");
    const uploaded = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    expect(uploaded.statusCode).toBe(201);
    const { filename } = uploaded.json();

    const storage = ctx.container.storage;
    const originalDelete = storage.delete;
    storage.delete = async () => {
      throw new Error("storage unavailable");
    };
    try {
      const failedDelete = await ctx.app.inject({
        method: "DELETE",
        url: `/api/v1/properties/${propertyId}/uploads/${filename}`,
        headers: { cookie },
      });
      expect(failedDelete.statusCode).toBe(500);
      expect(
        ctx.services.catalog.ownsPropertyUpload(propertyId, filename),
      ).toBe(true);
    } finally {
      storage.delete = originalDelete;
    }

    const retriedDelete = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${filename}`,
      headers: { cookie },
    });
    expect(retriedDelete.statusCode).toBe(204);
    const deletedImage = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/uploads/${filename}`,
    });
    expect(deletedImage.statusCode).toBe(404);
  });

  it("keeps a shared file until its last property's ownership is removed", async () => {
    const { payload, headers } = multipart(
      PNG_BYTES,
      "shared-owner.png",
      "image/png",
    );
    const uploaded = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    expect(uploaded.statusCode).toBe(201);
    const { filename } = uploaded.json();
    ctx.services.catalog.recordPropertyUpload(otherPropertyId, filename);

    const removeFirstOwner = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${filename}`,
      headers: { cookie },
    });
    expect(removeFirstOwner.statusCode).toBe(204);
    expect(ctx.services.catalog.ownsPropertyUpload(propertyId, filename)).toBe(
      false,
    );
    expect(
      ctx.services.catalog.ownsPropertyUpload(otherPropertyId, filename),
    ).toBe(true);
    const stillStored = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/uploads/${filename}`,
    });
    expect(stillStored.statusCode).toBe(200);

    const removeLastOwner = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${otherPropertyId}/uploads/${filename}`,
      headers: { cookie: otherCookie },
    });
    expect(removeLastOwner.statusCode).toBe(204);
    const removed = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/uploads/${filename}`,
    });
    expect(removed.statusCode).toBe(404);
  });

  it("preserves upload ownership when unused-image cleanup fails", async () => {
    const { payload, headers } = multipart(
      PNG_BYTES,
      "cleanup.png",
      "image/png",
    );
    const uploaded = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    expect(uploaded.statusCode).toBe(201);
    const { filename, url } = uploaded.json();
    const attached = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/images`,
      headers: { cookie, "content-type": "application/json" },
      payload: { imageUrl: url },
    });
    expect(attached.statusCode).toBe(201);

    const storage = ctx.container.storage;
    const originalDelete = storage.delete;
    storage.delete = async () => {
      throw new Error("storage unavailable");
    };
    try {
      const failedCleanup = await ctx.app.inject({
        method: "DELETE",
        url: `/api/v1/properties/${propertyId}/images/${attached.json().id}`,
        headers: { cookie },
      });
      expect(failedCleanup.statusCode).toBe(500);
      expect(
        ctx.services.catalog.ownsPropertyUpload(propertyId, filename),
      ).toBe(true);
    } finally {
      storage.delete = originalDelete;
    }

    const retriedDelete = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${filename}`,
      headers: { cookie },
    });
    expect(retriedDelete.statusCode).toBe(204);
  });

  it("preserves room-type upload ownership when image cleanup fails", async () => {
    const newRoomType = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/room-types`,
      headers: { cookie, "content-type": "application/json" },
      payload: { name: "Disposable Room Type", pricePerNightCents: 10000 },
    });
    expect(newRoomType.statusCode).toBe(201);
    const roomTypeToDelete = newRoomType.json();

    const uploads: Array<{ filename: string }> = [];
    for (const name of ["room-one.png", "room-two.png"]) {
      const { payload, headers } = multipart(PNG_BYTES, name, "image/png");
      const uploaded = await ctx.app.inject({
        method: "POST",
        url: `/api/v1/properties/${propertyId}/uploads`,
        headers: { ...headers, cookie },
        payload,
      });
      expect(uploaded.statusCode).toBe(201);
      const { filename, url } = uploaded.json();
      const attached = await ctx.app.inject({
        method: "POST",
        url: `/api/v1/properties/${propertyId}/room-types/${roomTypeToDelete.id}/images`,
        headers: { cookie, "content-type": "application/json" },
        payload: { imageUrl: url },
      });
      expect(attached.statusCode).toBe(201);
      uploads.push({ filename });
    }

    const storage = ctx.container.storage;
    const originalDelete = storage.delete;
    storage.delete = async () => {
      throw new Error("storage unavailable");
    };
    try {
      const failedDeletion = await ctx.app.inject({
        method: "DELETE",
        url: `/api/v1/properties/${propertyId}/room-types/${roomTypeToDelete.id}`,
        headers: { cookie },
      });
      expect(failedDeletion.statusCode).toBe(500);
    } finally {
      storage.delete = originalDelete;
    }

    for (const upload of uploads) {
      expect(
        ctx.services.catalog.ownsPropertyUpload(propertyId, upload.filename),
      ).toBe(true);
      const retriedDelete = await ctx.app.inject({
        method: "DELETE",
        url: `/api/v1/properties/${propertyId}/uploads/${upload.filename}`,
        headers: { cookie },
      });
      expect(retriedDelete.statusCode).toBe(204);
    }
  });

  it("serves the stored image with the right type", async () => {
    const { payload, headers } = multipart(PNG_BYTES, "x.png", "image/png");
    const uploaded = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    const { filename } = uploaded.json();

    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/uploads/${filename}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    const cleanup = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${filename}`,
      headers: { cookie },
    });
    expect(cleanup.statusCode).toBe(204);
  });

  it("refuses a file that is not an image, whatever the header says", async () => {
    const { payload, headers } = multipart(
      PDF_BYTES,
      "invoice.pdf",
      "image/png",
    );
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("UNSUPPORTED_IMAGE");
  });

  it("refuses a file whose bytes say one thing and whose name says another", async () => {
    const { payload, headers } = multipart(PDF_BYTES, "photo.png", "image/png");
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    expect(res.statusCode).toBe(400);
  });

  it("accepts a JPEG and a WebP", async () => {
    const jpeg = multipart(JPEG_BYTES, "a.jpg", "image/jpeg");
    const jpegRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...jpeg.headers, cookie },
      payload: jpeg.payload,
    });
    expect(jpegRes.statusCode).toBe(201);
    expect(jpegRes.json().mimeType).toBe("image/jpeg");
    const deleteJpeg = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${jpegRes.json().filename}`,
      headers: { cookie },
    });
    expect(deleteJpeg.statusCode).toBe(204);

    const webp = multipart(WEBP_BYTES, "a.webp", "image/webp");
    const webpRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...webp.headers, cookie },
      payload: webp.payload,
    });
    expect(webpRes.statusCode).toBe(201);
    expect(webpRes.json().mimeType).toBe("image/webp");
    const deleteWebp = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propertyId}/uploads/${webpRes.json().filename}`,
      headers: { cookie },
    });
    expect(deleteWebp.statusCode).toBe(204);
  });

  it("refuses an empty file", async () => {
    const { payload, headers } = multipart(
      new Uint8Array([]),
      "empty.png",
      "image/png",
    );
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("EMPTY_FILE");
  });

  it("refuses a file over the size limit", async () => {
    const big = new Uint8Array(6 * 1024 * 1024);
    big.set(PNG_BYTES, 0);
    const { payload, headers } = multipart(big, "big.png", "image/png");
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
  });

  it("refuses an unexpected field name", async () => {
    const { payload, headers } = multipart(
      PNG_BYTES,
      "a.png",
      "image/png",
      "other",
    );
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/uploads`,
      headers: { ...headers, cookie },
      payload,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("NO_FILE");
  });

  it("answers 404 for an unknown image", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/uploads/00000000-0000-0000-0000-000000000000.png",
    });
    expect(res.statusCode).toBe(404);
  });

  it("refuses a path traversal in the filename", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/uploads/..%2F..%2Fetc%2Fpasswd",
    });
    expect(res.statusCode).toBe(404);
  });
});
