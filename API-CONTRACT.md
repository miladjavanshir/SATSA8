# Data contract — `app_save_page`

The page save path is the only place where user content crosses a trust boundary.
This document is the single reference for the payload format, the limits and the
error codes on both sides (browser, RPC, database).

## 1. RPC signature (unchanged)

```
POST /rest/v1/rpc/app_save_page
{
  "p_user_id":      "<auth uid>",
  "p_page_id":      17,
  "p_content":      { ...page payload... },
  "p_base_version": 12
}
→ { "page_id": 17, "content": {...}, "version": 13, "updated_at": "..." }
```

The client keeps using exactly these four argument names; PostgREST resolves the
signature `app_save_page(uuid, int, jsonb, int)`.

## 2. Page payload

| key | type | limit (default) | notes |
|---|---|---|---|
| `intro` | string (sanitised HTML) | 512 KiB | |
| `certificates` | string (sanitised HTML) | 1 MiB | largest field in practice |
| `contacts` | string[7..9] | 192 KiB per item | 0..6 legacy slots, 7 = postal code, 8 = telefax |
| `table` | string[] | length = `tableRows × tableCols`; 96 KiB per cell | cell `0` carries header/design markers |
| `tableRows` | int 1..500 | | |
| `tableCols` | int 1..50 | | |
| `tableMeta` | `{bg?,align?}[]` | same length as `table` | only these two keys |
| `tableStyle` | int 1..6 | | |
| `styleId` | int 1..10 | | |
| `extraTables` | object[] ≤ 100 | 96 KiB per cell | **native mode only** |
| `contactExtras` | string[][9], each ≤ 50 | 96 KiB per item | **native mode only** |
| whole document | JSON | 4 MiB | |

Limits are not hard-coded in the browser: it reads them at login from
`app_page_contract()` (migration 01). Without that RPC it uses the values above.

### Two transports

* **legacy** (`native_extras = false`, the state of the deployed database today)
  only the six original keys are sent. `tableMeta`, `tableStyle`, `styleId` and
  the extra tables are packed into inert `<span title="app…1:…">` markers inside
  `certificates`; postal/telefax/extra contact boxes are packed into `contacts[6]`.
* **native** (`native_extras = true`, after migration 02)
  `tableMeta`, `tableStyle`, `styleId`, `extraTables` and `contactExtras` travel
  as ordinary top-level keys — no marker packing, no base64 inflation, and the
  stored row is readable by SQL. Older rows keep working: the reader accepts
  both shapes.

### Oversized fields

If a field exceeds its limit the client does **not** silently drop data. It
packs the field losslessly into a `appFieldPack2` envelope:

```html
<span title="appFieldPack2:<original byte length>:<CRC32>:<LZ base64>" aria-hidden="true"></span>
```

The reader verifies length and CRC before expanding, and leaves the envelope
untouched if either check fails (no partial or corrupted content is ever
rendered). `tools/payload-tools.js unpack` expands these envelopes offline.

## 3. Error codes

| SQLSTATE | message | meaning | retryable |
|---|---|---|---|
| `22023` | `APP_INVALID_PAGE_PAYLOAD` | a field is structurally invalid or over its limit | no (client rescues, then reports the field) |
| `42501` | `APP_NOT_PAGE_OWNER` | caller is not the owner of the page | no |
| `40001` | `APP_VERSION_CONFLICT` | `p_base_version` is stale | no — the client opens the conflict flow |
| `PGRST202` | function not found | migrations not applied | no |

With migration 02 the rejection carries the field:

```
SQLSTATE 22023
DETAIL: certificates: 612345 > 524288 (bytes)
HINT:   select public.app_diagnose_page_payload(<payload>) for every field size.
```

The browser parses `DETAIL` into `{field, bytes, limit, kind}` and shows it in the
save panel, so "the server rejected a field" can never be the whole message again.

## 4. Diagnostics

```sql
-- every field size and every violated rule for one page
select public.app_diagnose_page_payload(content) from public.app_pages where page_id = 17;

-- only the violated rules (first failure = what the save RPC would raise)
select v.* from public.app_pages p, lateral public.app_page_payload_violations(p.content) v where p.page_id = 17;

-- the limits the browser will adopt
select public.app_page_contract();
```

Browser console:

```js
BookCloud.limits()                 // active limits
BookCloud.contract()               // {version, nativeExtras, limits}
BookCloud.diagnosePage(payload)    // {report, violations, payload, bytes}
BookCloud.measurePagePayload(sent) // per-field bytes of an outbound object
```

## 5. Draft export

The "download draft backup" button in the save panel writes:

```json
{ "format": "capability-book-local-drafts-v1", "exportedAt": "...",
  "lastServerError": { "code": "22023", "message": "APP_INVALID_PAGE_PAYLOAD",
                       "fieldReport": { "total": 0, "limits": {}, "top": [] },
                       "violations": [ { "field": "certificates", "bytes": 0, "limit": 0 } ] },
  "drafts": [ { "kind": "page", "pageId": 17, "payload": {}, "baseVersion": 12 } ] }
```

Paste that file (or a single `payload`) into `app_diagnose_page_payload()` to get
the database's own verdict for the exact draft that failed.
