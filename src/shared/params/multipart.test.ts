import { describe, expect, it } from "vitest";
import { sliceRawHttp } from "./http-slice";
import { multipartAdapter } from "./multipart";

describe("multipartAdapter", () => {
  it("parses quoted boundaries, text parts, and read-only file parts with metadata", () => {
    const boundary = "----WebKitFormBoundary7MA4YWxkTrZu0gW";
    const fileBytes = "PNGDATA_LINE1\r\nPNGDATA_LINE2";
    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="title"',
      "",
      "hello world",
      `--${boundary}`,
      'Content-Disposition: form-data; name="upload"; filename="photo.png"',
      "Content-Type: image/png",
      "",
      fileBytes,
      `--${boundary}--`,
      "",
    ].join("\r\n");

    const raw = `POST /upload HTTP/1.1\r\nHost: example.com\r\nContent-Type: multipart/form-data; charset=utf-8; boundary="${boundary}"\r\n\r\n${body}`;
    const res = multipartAdapter.parse(sliceRawHttp(raw));

    expect(res.errors).toEqual([]);
    expect(res.rows.length).toBe(2);

    const textRow = res.rows[0];
    expect(textRow?.id).toBe("multipart:0");
    expect(textRow?.name).toBe("title");
    expect(textRow?.value).toBe("hello world");
    expect(textRow?.readOnly).toBeUndefined();

    const fileRow = res.rows[1];
    expect(fileRow?.id).toBe("multipart:1");
    expect(fileRow?.name).toBe("upload");
    expect(fileRow?.type).toBe("file");
    expect(fileRow?.readOnly).toBe(true);
    expect(fileRow?.value).toBe("");
    expect(fileRow?.fileMeta).toEqual({
      filename: "photo.png",
      contentType: "image/png",
      bytes: fileBytes.length,
    });
  });

  it("edits, adds, removes, and reorders text parts while keeping file and untouched parts byte-exact", () => {
    const boundary = "B+.*";
    const filePart = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="bin"; filename="a.bin"',
      "Content-Type: application/octet-stream",
      "",
      "RAW_UNTOUCHED_BYTES_123",
    ].join("\r\n");
    const untouchedTextPart = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="keep"; x-custom=1',
      "X-Extra: preserve-me",
      "",
      "same",
    ].join("\r\n");
    const editTextPart = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="note"',
      "",
      "old",
    ].join("\r\n");

    const body = `${editTextPart}\r\n${filePart}\r\n${untouchedTextPart}\r\n--${boundary}--\r\n`;
    const raw = `POST /up HTTP/1.1\r\nContent-Type: multipart/form-data; boundary=${boundary}\r\n\r\n${body}`;

    const edited = multipartAdapter.applyEdits?.(raw, [
      { type: "edit", id: "multipart:0", name: "title", value: "updated" },
      { type: "add", location: "multipart", name: "added", value: "yes" },
    ]);
    expect(edited?.ok).toBe(true);
    expect(edited?.raw).toContain(
      'Content-Disposition: form-data; name="title"\r\n\r\nupdated\r\n',
    );
    expect(edited?.raw).toContain(`${filePart}\r\n`);
    expect(edited?.raw).toContain(`${untouchedTextPart}\r\n`);
    expect(edited?.raw).toContain(
      'Content-Disposition: form-data; name="added"\r\n\r\nyes\r\n--B+.*--\r\n',
    );

    // Editing a read-only file part is rejected without mutating raw.
    const rejected = multipartAdapter.applyEdits?.(raw, [
      { type: "edit", id: "multipart:1", value: "tampered" },
    ]);
    expect(rejected?.ok).toBe(false);
    expect(rejected?.raw).toBe(raw);
    expect(rejected?.errors[0]).toMatch(/read-only/i);

    const removed = multipartAdapter.applyEdits?.(raw, [{ type: "remove", id: "multipart:0" }]);
    expect(removed?.ok).toBe(true);
    expect(removed?.raw).toBe(
      `POST /up HTTP/1.1\r\nContent-Type: multipart/form-data; boundary=${boundary}\r\n\r\n${filePart}\r\n${untouchedTextPart}\r\n--${boundary}--\r\n`,
    );

    const reordered = multipartAdapter.applyEdits?.(raw, [
      {
        type: "reorder",
        location: "multipart",
        ids: ["multipart:2", "multipart:1", "multipart:0"],
      },
    ]);
    expect(reordered?.ok).toBe(true);
    expect(reordered?.raw).toBe(
      `POST /up HTTP/1.1\r\nContent-Type: multipart/form-data; boundary=${boundary}\r\n\r\n${untouchedTextPart}\r\n${filePart}\r\n${editTextPart}\r\n--${boundary}--\r\n`,
    );
  });

  it("reports missing boundary cleanly without crashing", () => {
    const raw = "POST /up HTTP/1.1\r\nContent-Type: multipart/form-data\r\n\r\n--x\r\n--x--";
    const res = multipartAdapter.parse(sliceRawHttp(raw));
    expect(res.rows).toEqual([]);
    expect(res.errors).toEqual(["Missing multipart boundary"]);
  });

  it("blocks boundary smuggling in values and header injection in field names", () => {
    const raw = [
      "POST /up HTTP/1.1",
      "Content-Type: multipart/form-data; boundary=B",
      "",
      "--B",
      'Content-Disposition: form-data; name="a"',
      "",
      "ok",
      "--B--",
      "",
    ].join("\r\n");

    const smuggleEdit = multipartAdapter.applyEdits?.(raw, [
      {
        type: "edit",
        id: "multipart:0",
        value: 'x\r\n--B\r\nContent-Disposition: form-data; name="evil"\r\n\r\nhacked',
      },
    ]);
    expect(smuggleEdit?.ok).toBe(false);
    expect(smuggleEdit?.raw).toBe(raw);

    const smuggleAdd = multipartAdapter.applyEdits?.(raw, [
      { type: "add", location: "multipart", name: "bad", value: "--B--" },
    ]);
    expect(smuggleAdd?.ok).toBe(false);

    const badName = multipartAdapter.applyEdits?.(raw, [
      { type: "edit", id: "multipart:0", name: 'evil"\r\nX-Injected: 1' },
    ]);
    expect(badName?.ok).toBe(false);

    const trailingSpaceBoundary =
      'POST /up HTTP/1.1\r\nContent-Type: multipart/form-data; boundary="bad "\r\n\r\n--bad --\r\n';
    expect(multipartAdapter.parse(sliceRawHttp(trailingSpaceBoundary)).errors).toEqual([
      "Invalid multipart boundary",
    ]);

    const ctlBoundary = multipartAdapter.parse({
      kind: "request",
      headers: [{ name: "Content-Type", value: 'multipart/form-data; boundary="bad\nbound"' }],
      body: "--bad\nbound--\r\n",
    });
    expect(ctlBoundary.errors).toEqual(["Invalid multipart boundary"]);
  });

  it("handles compact empty parts, Turkish uppercase headers, x-content-disposition, and missing closing boundary", () => {
    const compact = [
      "POST /up HTTP/1.1",
      "Content-Type: multipart/form-data; boundary=B",
      "",
      "--B",
      'Content-Disposition: form-data; name="empty"',
      "",
      "--B--",
      "",
    ].join("\r\n");
    const parsedCompact = multipartAdapter.parse(sliceRawHttp(compact));
    expect(parsedCompact.errors).toEqual([]);
    expect(parsedCompact.rows.map((r) => [r.name, r.value])).toEqual([["empty", ""]]);

    const editedCompact = multipartAdapter.applyEdits?.(compact, [
      { type: "edit", id: "multipart:0", name: "filled", value: "hello" },
    ]);
    expect(editedCompact?.ok).toBe(true);
    expect(editedCompact?.raw).toBe(
      [
        "POST /up HTTP/1.1",
        "Content-Type: multipart/form-data; boundary=B",
        "",
        "--B",
        'Content-Disposition: form-data; name="filled"',
        "",
        "hello",
        "--B--",
        "",
      ].join("\r\n"),
    );

    const trickyHeaders = [
      "POST /up HTTP/1.1",
      "Content-Type: multipart/form-data; boundary=B",
      "",
      "--B",
      "X-Custom: \u0130stanbul",
      'X-Content-Disposition: form-data; name="decoy"',
      'Content-Disposition: form-data; name="real"',
      "",
      "val",
      "--B--",
      "",
    ].join("\r\n");
    const renamed = multipartAdapter.applyEdits?.(trickyHeaders, [
      { type: "edit", id: "multipart:0", name: "next" },
    ]);
    expect(renamed?.ok).toBe(true);
    expect(renamed?.raw).toContain('X-Content-Disposition: form-data; name="decoy"');
    expect(renamed?.raw).toContain('Content-Disposition: form-data; name="next"');

    // Missing closing boundary + missing trailing newline must not glue --B-- onto value.
    const truncatedBoundary =
      'POST /up HTTP/1.1\r\nContent-Type: multipart/form-data; boundary=B\r\n\r\n--B\r\nContent-Disposition: form-data; name="a"\r\n\r\nfirst\r\n--B\r\nContent-Disposition: form-data; name="b"\r\n\r\nnoeol';
    const reorderedTrunc = multipartAdapter.applyEdits?.(truncatedBoundary, [
      { type: "reorder", location: "multipart", ids: ["multipart:1", "multipart:0"] },
    ]);
    expect(reorderedTrunc?.ok).toBe(true);
    expect(reorderedTrunc?.raw).toContain("noeol\r\n--B\r\n");
    expect(reorderedTrunc?.raw).toContain("first\r\n--B--\r\n");
  });
});
