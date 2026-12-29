# HTTP API

Paths are UTF-8, relative to the root and start with a volume, such as `HDD-Storage/Photos/a.jpg`. Replies are JSON unless noted. Errors use a non-2xx status and `{"error": "..."}`.

- Every request needs the exact `Host`. A `POST` also needs the exact `Origin`, `X-Hemofiles: 1` and `Content-Length`.
- Every `/api/` route except `login` needs the session cookie. With `--passwordless` there is no session, and `login` and `logout` return 404.

| Route | Input | Result |
|---|---|---|
| `GET /healthz` | | `{"status":"ok"}`; the process is up, not proof that the disks are |
| `POST /api/login` | `{"token"}` or, on a LAN, `{"username","password"}` | sets the session cookie |
| `POST /api/logout` | `{}` | ends the session and its transfers |
| `GET /api/volumes` | | `{"open", "volumes":[{"name","total","free"}]}` in bytes |
| `GET /api/list` | `path` | `{"writable","entries","truncated","limited","incomplete","pending","omitted"}` |
| `GET /api/search` | `path`, `q`, optional `fuzzy=1` | same as `list` |
| `GET /api/grep` | `path`, `q`, optional `regex=1`, `glob=*.srt` | `{"entries","truncated","files","skipped"}` |
| `GET /api/download` | `path`, optional one-part `Range` | the file as an attachment |
| `POST /api/upload` | `path` of the new file, raw bytes as body | never overwrites |
| `POST /api/mkdir` | `{"path"}` | |
| `POST /api/copy`, `POST /api/move` | `{"path","to"}` | never overwrites; a move between volumes returns `recovery` |
| `POST /api/delete` | `{"path","confirm":true}` | one file or empty folder, permanently |
| `GET /api/inspect` | `path` of a ZIP, TAR or compressed TAR | `{"entries":[{"path","dir","size"}]}` |
| `POST /api/archive` | `{"format":"zip" or "tar","paths":[...]}` | the archive as an attachment |
| `GET /api/preview` | `path` of a PNG, JPEG, WebP, GIF, BMP or SVG | a new PNG, longest side up to 1,600 pixels |
| `GET /api/view` | `path` | `{"kind":"text","language","lines":[[[tone,text]]],"truncated"}` with `pages` for PDF, `{"kind":"markdown","html"}` or `{"kind":"table","rows":[[cell]],"truncated"}` |
| `GET /api/checksum` | `path` | `{"sha256":"hex","size"}` in bytes |
| `GET /api/diff` | `path`, `other` | `{"hunks":[{"header","lines":[[op,text]]}],"same","truncated"}` |

If a transfer cannot confirm the outcome after publication, the error response includes `checkPaths: true`. Inspect the source and destination before retrying: the destination may already exist, and the source might be in a recovery folder. On disconnect, no response is guaranteed and cancellation does not undo publication.

These viewer GETs share four workers with downloads. Retry a busy 503 later. For text, tables and comparisons, `truncated` marks a display limit, not a resumable scan.

An entry has `name`, `path`, `dir`, `size`, `partial`, `modified` (Unix seconds) and `writable`. The size of a folder includes everything below it. With `partial` it is only a lower bound. `pending` means the scan is unfinished: ask again to continue. `omitted` counts items directly in this folder that are never listed, such as links and other mounts. `limited` means a readable entry did not fit in the 1,000-row response. Changing the sort in the browser sorts only the returned rows. `incomplete` is separate: the scan is pending, hit a traversal bound, or skipped some data. `truncated` remains the aggregate of both flags.

`grep` searches lines for a case-insensitive literal substring or, with `regex=1`, a regular expression. `glob` filters filenames case-sensitively. Both `q` and `glob` have a 255-byte limit. Invalid or unsupported expressions return 400. Each file entry has `dir:false`, `writable:false`, up to five `matches` and `more` if additional lines matched. A match has a one-based `line`, up to 200 Unicode code points of `text`, and zero-based `start` and exclusive `end` in code points within that excerpt. They mark the first hit, clipped to the excerpt.

`files` counts text files scanned. `skipped` counts rejected entries, including filtered files and excluded folders. `truncated` signals a [search limit](details.md#search-and-the-index). Each request starts a new scan.
