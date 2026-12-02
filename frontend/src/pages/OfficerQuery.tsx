import { Fragment, useEffect, useRef, useState } from 'react'
import { api, exportMoneyFlowsUniqueUrl, exportMoneyFlowsUrl, objectUrl, post, saveCsvFromUrl, saveSlipPdf, waitForSlipPdf, type SlipPdfJob } from '../lib/api'
import { arkhamAddressUrl, bestTronscanUrl, firstTxid, traceDeskAddressUrl, tronscanTxUrl } from '../lib/explorers'
import { fmtINR, fmtIST, fmtTime, previewJoined, shortKey } from '../lib/format'

type Folder = 'all' | 'deposit' | 'withdrawal' | 'bankingqr' | 'other'
type RailType = 'upi' | 'bank_account' | 'crypto_wallet'
type View = 'slips' | 'unique'
type Side = 'both' | 'deposit' | 'withdrawal'
type ChainFilter = '' | 'verified' | 'derived' | 'ambiguous' | 'unresolved' | 'unchecked'

interface SlipRow {
  duplicate_count?: number
  source_keys?: string[]
  source_key: string
  direction: string
  gambler: string
  amount_inr?: number | null
  utr: string
  rail_type: string
  rail_id: string
  rail_id_raw?: string
  wallet_status?: string
  txid?: string
  txids?: string[] | string
  tx_status?: string
  tx_method?: string
  tx_confidence?: string
  tx_time?: string
  tx_amount?: number | null
  tx_token?: string
  tx_contract_ret?: string
  chain_checked_utc?: string
  account_holder: string
  ifsc: string
  network: string
  last_modified: string
  seen_utc?: string
  has_object: boolean
}

interface UniqueRow {
  duplicate_count?: number
  rail_type: string
  rail_id: string
  rail_id_raw?: string
  wallet_status?: string
  txid?: string
  txids?: string[] | string
  tx_status?: string
  tx_method?: string
  tx_confidence?: string
  tx_time?: string
  tx_amount?: number | null
  tx_token?: string
  chain_checked_utc?: string
  rail_quality?: string
  account_holder: string
  ifsc: string
  network: string
  utrs?: string
  utr_count?: number
  slips: number
  image_hits?: number
  amount_inr?: number | null
  first_seen: string
  last_seen: string
  sample_key: string
  has_object: boolean
}

interface SlipResp {
  duplicates_removed?: number
  source_files_total?: number
  transactions: number
  sum_amount_inr: number
  distinct_rails: number
  rows_total: number
  items: SlipRow[]
}

interface UniqueResp {
  duplicates_removed?: number
  source_files_total?: number
  transactions: number
  sum_amount_inr: number
  distinct_rails: number
  rows_total: number
  image_hits?: number
  decoded_wallets?: number
  items: UniqueRow[]
}

interface HitRow {
  duplicate_count?: number
  source_keys?: string[]
  source_key: string
  folder: string
  direction: string
  amount_inr?: number | null
  utr: string
  rail_type: string
  rail_id: string
  account_holder: string
  ifsc: string
  network: string
  last_modified: string
  seen_utc?: string
  origins: string[]
  origin_label: string
  has_object: boolean
}

interface HitResp {
  duplicates_removed?: number
  source_files_total?: number
  rail_id: string
  rows_total: number
  items: HitRow[]
}

const FOLDERS: { id: Folder; label: string; hint: string }[] = [
  { id: 'all', label: 'All', hint: 'Every folder in the bucket' },
  { id: 'deposit', label: 'Deposit', hint: 'deposit/ customer slips' },
  { id: 'withdrawal', label: 'Withdrawal', hint: 'withdrawal/ payout proofs' },
  { id: 'bankingqr', label: 'Banking QR', hint: 'bankingqr/ + qrcode/' },
  { id: 'other', label: 'Other folders', hint: 'chat, gateway, rest' },
]

const RAILS: { id: RailType; label: string }[] = [
  { id: 'upi', label: 'UPI / VPA' },
  { id: 'bank_account', label: 'Bank accounts' },
  { id: 'crypto_wallet', label: 'Crypto wallets' },
]

const SIDES: { id: Side; label: string; hint: string }[] = [
  { id: 'both', label: 'Both sides', hint: 'Deposit-collect + withdrawal-pay rails together' },
  { id: 'deposit', label: 'Deposits — collect', hint: 'UPI/VPA + wallets criminals used to COLLECT deposits in range' },
  { id: 'withdrawal', label: 'Withdrawals — pay', hint: 'Bank accounts + wallets used to PAY gamblers in range' },
]

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function defaultFrom(): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - 7)
  return isoDate(d)
}

function defaultTo(): string {
  return isoDate(new Date())
}

const ALL_DAY_FROM = '00:00'
const ALL_DAY_TO = '23:59'

function combineDateTime(date: string, time: string, isEnd: boolean): string {
  if (!date) return ''
  const fallback = isEnd ? ALL_DAY_TO : ALL_DAY_FROM
  const raw = (time || fallback).trim() || fallback
  const parts = raw.split(':')
  const hh = (parts[0] || (isEnd ? '23' : '00')).padStart(2, '0')
  const mm = (parts[1] || '00').padStart(2, '0').slice(0, 2)
  let ss = parts[2]?.slice(0, 2) ?? (isEnd ? '59' : '00')
  if (!parts[2]) ss = isEnd ? '59' : '00'
  return `${date}T${hh}:${mm}:${ss}Z`
}

function utcIsoToIstShort(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const ist = new Date(d.getTime() + 5.5 * 3600 * 1000)
  const dd = String(ist.getUTCDate()).padStart(2, '0')
  const mo = String(ist.getUTCMonth() + 1).padStart(2, '0')
  const hh = String(ist.getUTCHours()).padStart(2, '0')
  const mm = String(ist.getUTCMinutes()).padStart(2, '0')
  return `${dd}-${mo} ${hh}:${mm} IST`
}

function shortUtc(iso: string): string {
  // "2026-09-23T10:30:00Z" -> "23-09 10:30"
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
  if (m) return `${m[3]}-${m[2]} ${m[4]}:${m[5]}`
  return iso.length > 16 ? iso.slice(0, 16).replace('T', ' ') : iso
}

function describeRange(since: string, until: string): string {
  const istA = utcIsoToIstShort(since)
  const istB = utcIsoToIstShort(until)
  const ist = istA && istB ? ` (${istA} → ${istB})` : ''
  return `${shortUtc(since)} → ${shortUtc(until)} UTC${ist}`
}

function railColLabel(rail: RailType): string {
  if (rail === 'upi') return 'UPI / VPA'
  if (rail === 'bank_account') return 'Account number'
  return 'Wallet address'
}

function railFileTag(rail: RailType): string {
  if (rail === 'bank_account') return 'bank'
  if (rail === 'crypto_wallet') return 'crypto'
  return 'upi'
}

const CHAIN_FILTERS: { id: ChainFilter; label: string }[] = [
  { id: '', label: 'All chain states' },
  { id: 'verified', label: 'Verified tx' },
  { id: 'derived', label: 'Derived tx' },
  { id: 'ambiguous', label: 'Ambiguous' },
  { id: 'unresolved', label: 'Unresolved' },
  { id: 'unchecked', label: 'Not checked' },
]

function txidList(value: string[] | string | undefined | null): string[] {
  if (!value) return []
  let items: unknown[] = []
  if (Array.isArray(value)) items = value
  else {
    const raw = String(value).trim()
    if (!raw) return []
    try {
      const parsed: unknown = JSON.parse(raw)
      items = Array.isArray(parsed) ? parsed : [parsed]
    } catch {
      items = raw.split(/[,\s]+/)
    }
  }
  const out: string[] = []
  for (const item of items) {
    const s = String(item ?? '').trim().toLowerCase()
    if (/^[0-9a-f]{64}$/.test(s) && !out.includes(s)) out.push(s)
  }
  return out
}

function chainLabel(status: string): string {
  if (status === 'verified') return 'verified'
  if (status === 'derived') return 'derived'
  if (status === 'ambiguous') return 'ambiguous'
  if (status === 'unresolved') return 'unresolved'
  return 'unchecked'
}

function chainTitle(row: { tx_status?: string; tx_method?: string; tx_confidence?: string; wallet_status?: string; chain_checked_utc?: string }): string {
  const st = row.tx_status || 'unchecked'
  const parts = [
    st === 'verified'
      ? 'Full transaction hash read from the slip and confirmed on Tronscan.'
      : st === 'derived'
        ? 'Transaction hash reconstructed from the OCR fragment and cross-checked on-chain.'
        : st === 'ambiguous'
          ? 'Several on-chain transactions fit; every candidate is listed — not asserted as fact.'
          : st === 'unresolved'
            ? 'No unique on-chain transaction could be proven from this slip.'
            : 'Not yet checked against Tronscan.',
  ]
  if (row.tx_method) parts.push(`method: ${row.tx_method}`)
  if (row.tx_confidence) parts.push(`confidence: ${row.tx_confidence}`)
  if (row.wallet_status) parts.push(`wallet: ${row.wallet_status}`)
  if (row.chain_checked_utc) parts.push(`checked: ${fmtTime(row.chain_checked_utc)}`)
  return parts.join(' · ')
}

function ChainCell({ row }: { row: {
  txid?: string
  txids?: string[] | string
  tx_status?: string
  tx_method?: string
  tx_confidence?: string
  tx_time?: string
  tx_amount?: number | null
  tx_token?: string
  wallet_status?: string
  chain_checked_utc?: string
} }) {
  const status = (row.tx_status || '').toLowerCase()
  const candidates = txidList(row.txids)
  const tx = firstTxid(row.txid) || firstTxid(row.txids)
  if (status === 'ambiguous' && candidates.length > 0) {
    return (
      <div className="oq-tx-cell">
        <span className="chain-badge chain-ambiguous" title={chainTitle(row)}>ambiguous</span>
        <details className="oq-tx-candidates">
          <summary>{candidates.length} candidate{candidates.length === 1 ? '' : 's'}</summary>
          <ul>
            {candidates.slice(0, 8).map((c) => (
              <li key={c}>
                <a className="mono tiny" href={tronscanTxUrl(c)} target="_blank" rel="noreferrer" title={c}>
                  {c.slice(0, 10)}…{c.slice(-8)}
                </a>
              </li>
            ))}
          </ul>
        </details>
      </div>
    )
  }
  return (
    <div className="oq-tx-cell">
      {tx ? (
        <a className="mono small oq-txid" href={tronscanTxUrl(tx)} target="_blank" rel="noreferrer" title={tx}>
          {tx.slice(0, 10)}…{tx.slice(-8)}
        </a>
      ) : (
        <span className="tiny dim">no hash</span>
      )}
      <span className={`chain-badge chain-${status || 'unchecked'}`} title={chainTitle(row)}>
        {chainLabel(status)}
      </span>
      {row.tx_time ? (
        <div className="tiny dim">
          {fmtTime(row.tx_time)}
          {row.tx_amount != null ? ` · ${row.tx_amount} ${row.tx_token || ''}` : ''}
        </div>
      ) : null}
    </div>
  )
}

function uniqueColSpan(): number {
  // crypto: address, network, tx hash, image hits, slips, first, last, sample
  // bank:   address, UTR, holder/IFSC, slips, amount, first, last, sample
  // upi:    address, UTR, network, slips, amount, first, last, sample
  return 8
}

function clickOnControl(target: EventTarget | null): boolean {
  let n = target as HTMLElement | null
  while (n) {
    const tag = n.tagName
    if (tag === 'A' || tag === 'BUTTON') return true
    n = n.parentElement
  }
  return false
}

function csvFilename(kind: View, next: { folder: Folder; rail_type: RailType; since: string; until: string; direction?: Side }): string {
  const safe = (s: string) => s.replace(/:/g, '').replace(/T/g, '_')
  const side = next.direction && next.direction !== 'both' ? `-${next.direction}` : ''
  return `${kind === 'unique' ? 'unique-addresses' : next.rail_type === 'crypto_wallet' ? 'transactions' : 'all-slips'}-${next.folder}-${railFileTag(next.rail_type)}${side}-${safe(next.since)}-to-${safe(next.until)}.csv`
}

export function OfficerQuery() {
  const [fromDate, setFromDate] = useState(defaultFrom)
  const [toDate, setToDate] = useState(defaultTo)
  const [fromTime, setFromTime] = useState(ALL_DAY_FROM)
  const [toTime, setToTime] = useState(ALL_DAY_TO)
  const [folder, setFolder] = useState<Folder>('all')
  const [railType, setRailType] = useState<RailType>('upi')
  const [direction, setDirection] = useState<Side>('both')
  const [chainFilter, setChainFilter] = useState<ChainFilter>('')
  const [view, setView] = useState<View>('unique')
  const [queryInput, setQueryInput] = useState('')
  const [applied, setApplied] = useState<{
    since: string
    until: string
    folder: Folder
    rail_type: RailType
    direction: Side
    chain: ChainFilter
    view: View
    q: string
  } | null>(null)
  // Filter buttons can be clicked while a query is running. Serialize work
  // and coalesce intermediate selections instead of flooding SQLite with
  // concurrent aggregates whose late responses overwrite the newest result.
  const queryRunning = useRef(false)
  const pendingQuery = useRef<{ next: NonNullable<typeof applied>; page: number } | null>(null)
  const [slips, setSlips] = useState<SlipResp | null>(null)
  const [uniques, setUniques] = useState<UniqueResp | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [dlBusy, setDlBusy] = useState<View | null>(null)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [pdfProgress, setPdfProgress] = useState('')
  const [pdfNote, setPdfNote] = useState('')
  const pdfCancelled = useRef(false)
  useEffect(() => {
    pdfCancelled.current = false
    return () => { pdfCancelled.current = true }
  }, [])
  const [page, setPage] = useState(0)
  const [openRail, setOpenRail] = useState('')
  const [hits, setHits] = useState<HitResp | null>(null)
  const [hitsBusy, setHitsBusy] = useState(false)
  const [hitsErr, setHitsErr] = useState('')
  const limit = 200

  const paramsOf = (next: NonNullable<typeof applied>) => ({
    rail_type: next.rail_type,
    q: next.q,
    since: next.since,
    until: next.until,
    folder: next.folder === 'all' ? '' : next.folder,
    source: 'object',
    direction: next.direction,
    tx_status: next.rail_type === 'crypto_wallet' ? next.chain : '',
  })

  async function run(next: NonNullable<typeof applied>, nextPage = 0) {
    pendingQuery.current = { next, page: nextPage }
    setApplied(next)
    if (queryRunning.current) return
    queryRunning.current = true
    setError('')
    setBusy(true)
    try {
      while (pendingQuery.current) {
        const request = pendingQuery.current
        pendingQuery.current = null
        await executeQuery(request.next, request.page)
      }
    } finally {
      queryRunning.current = false
      setBusy(false)
    }
  }

  async function executeQuery(next: NonNullable<typeof applied>, nextPage: number) {
    setError('')
    try {
      if (next.view === 'unique') {
        const resp = await api<UniqueResp>(
          '/api/money-flows-unique',
          { ...paramsOf(next), deduplicate: next.rail_type === 'crypto_wallet', limit, offset: nextPage * limit },
          60000,
        )
        if (pendingQuery.current) return
        setUniques(resp)
        setSlips(null)
      } else {
        const resp = await api<SlipResp>(
          '/api/money-flows',
          { ...paramsOf(next), deduplicate: next.rail_type === 'crypto_wallet', limit, offset: nextPage * limit },
          60000,
        )
        if (pendingQuery.current) return
        setSlips(resp)
        setUniques(null)
      }
      setPage(nextPage)
      setOpenRail('')
      setHits(null)
      setHitsErr('')
    } catch (e) {
      if (pendingQuery.current) return
      setSlips(null)
      setUniques(null)
      setError(String(e))
    }
  }

  function currentSinceUntil(): { since: string; until: string } {
    return {
      since: combineDateTime(fromDate, fromTime, false),
      until: combineDateTime(toDate, toTime, true),
    }
  }

  function apply() {
    if (!fromDate || !toDate) {
      setError('Select both From and To dates.')
      return
    }
    if (fromDate > toDate) {
      setError('From date must be on or before To date.')
      return
    }
    const { since, until } = currentSinceUntil()
    if (since > until) {
      setError('From date+time must be on or before To date+time.')
      return
    }
    void run({
      since,
      until,
      folder,
      rail_type: railType,
      direction,
      chain: chainFilter,
      view,
      q: queryInput.trim(),
    })
  }

  function pickDirection(next: Side) {
    setDirection(next)
    if (applied) void run({ ...applied, direction: next, ...currentSinceUntil(), q: queryInput.trim() })
  }

  function pickFolder(next: Folder) {
    setFolder(next)
    if (applied) void run({ ...applied, folder: next, ...currentSinceUntil(), q: queryInput.trim() })
  }

  function pickRail(next: RailType) {
    setRailType(next)
    const chain = next === 'crypto_wallet' ? chainFilter : ''
    if (applied) void run({ ...applied, rail_type: next, chain, ...currentSinceUntil(), q: queryInput.trim() })
  }

  function pickChain(next: ChainFilter) {
    setChainFilter(next)
    if (applied) void run({ ...applied, chain: next, ...currentSinceUntil(), q: queryInput.trim() })
  }

  function pickView(next: View) {
    setView(next)
    if (applied) void run({ ...applied, view: next, ...currentSinceUntil(), q: queryInput.trim() })
  }

  async function downloadCsv(kind: View, side?: Side) {
    if (!applied) return
    setError('')
    setDlBusy(kind)
    try {
      const useSide = side ?? applied.direction
      const compact = applied.rail_type === 'crypto_wallet' ? { profile: 'compact' } : {}
      const url = kind === 'unique'
        ? exportMoneyFlowsUniqueUrl({ ...paramsOf(applied), direction: useSide, ...compact })
        : exportMoneyFlowsUrl({
            ...paramsOf(applied),
            direction: useSide,
            ...compact,
            ...(applied.rail_type === 'crypto_wallet' ? { deduplicate: 'true' } : {}),
          })
      await saveCsvFromUrl(url, csvFilename(kind, { ...applied, direction: useSide }))
    } catch (e) {
      setError(`CSV download failed: ${String(e)}`)
    } finally {
      setDlBusy(null)
    }
  }

  function setPreset(days: number) {
    const to = defaultTo()
    const from = new Date()
    from.setUTCDate(from.getUTCDate() - (days - 1))
    setFromDate(isoDate(from))
    setToDate(to)
    setFromTime(ALL_DAY_FROM)
    setToTime(ALL_DAY_TO)
  }

  async function downloadPdf() {
    if (!applied || applied.rail_type !== 'crypto_wallet' || pdfBusy) return
    const selected = { ...applied }
    setPdfBusy(true)
    setPdfNote('')
    setPdfProgress('Queueing PDF…')
    const filename = `crypto-slips-${selected.since.slice(0, 10)}-to-${selected.until.slice(0, 10)}.pdf`
    try {
      const started = await post<SlipPdfJob>('/api/export/crypto-slips-pdf', paramsOf(selected))
      const job = await waitForSlipPdf(started, setPdfProgress, () => pdfCancelled.current)
      if (pdfCancelled.current) return
      if (job.state !== 'complete') throw new Error(job.error || 'PDF preparation failed')
      setPdfProgress('Downloading PDF…')
      await saveSlipPdf(job.id, filename)
      setPdfNote(`${job.slips} deduplicated slips · ${job.duplicates_removed ?? 0} duplicate copies grouped${job.excluded_non_images ? ` · ${job.excluded_non_images} non-image sources not included` : ''}${job.excluded_reviewed_records ? ` · ${job.excluded_reviewed_records} reviewed test/non-evidence records excluded` : ''}. Originals are retained.`)
    } catch (e) {
      if (!pdfCancelled.current) setPdfNote(`PDF download failed: ${String(e)}`)
    } finally {
      if (!pdfCancelled.current) { setPdfBusy(false); setPdfProgress('') }
    }
  }

  function setAllDay() {
    setFromTime(ALL_DAY_FROM)
    setToTime(ALL_DAY_TO)
  }

  async function loadHits(railId: string) {
    if (!applied) return
    setHitsBusy(true)
    setHitsErr('')
    setHits(null)
    try {
      const resp = await api<HitResp>(
        '/api/money-flows-unique-hits',
        {
          ...paramsOf(applied),
          rail_id: railId,
          deduplicate: true,
          limit: 2000,
          offset: 0,
        },
        60000,
      )
      setHits(resp)
    } catch (e) {
      setHitsErr(String(e))
    } finally {
      setHitsBusy(false)
    }
  }

  function toggleRow(railId: string) {
    if (!railId) return
    if (openRail === railId) {
      setOpenRail('')
      setHits(null)
      setHitsErr('')
      return
    }
    setOpenRail(railId)
    void loadHits(railId)
  }

  useEffect(() => {
    if (!openRail) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenRail('')
        setHits(null)
        setHitsErr('')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openRail])

  const data = view === 'unique' ? uniques : slips
  const total = data?.rows_total ?? 0
  const folderHint = FOLDERS.find((f) => f.id === (applied?.folder ?? folder))?.hint ?? ''
  const span = applied ? uniqueColSpan() : 7
  const pdfDownloadButton = applied?.rail_type === 'crypto_wallet' ? (
    <button className="btn" disabled={busy || pdfBusy || !!dlBusy} onClick={() => void downloadPdf()}
      title="Image-only PDF: one original slip per page after deduplication. No added text, cover or appendix. Up to 500 distinct slips per pack; larger selections require a narrower range.">
      {pdfBusy ? pdfProgress || 'Preparing PDF…' : '⬇ Deduplicated slips PDF'}
    </button>
  ) : null

  return (
    <>
      <div className="pg-header">
        <div className="pg-header-left">
          <span className="pg-header-icon">⬇</span>
          <div>
            <h1 className="pg-header-title">Date range</h1>
            <div className="pg-header-sub">
              Folder where the file lives → UPI / bank / wallet → unique addresses for notices, deduplicated crypto slips for evidence.
              Money side splits deposit-collect rails from withdrawal-pay rails; ⬇ Deposit CSV / ⬇ Withdrawal CSV download one row per address for the selected day &amp; time range.
            </div>
          </div>
        </div>
        <div className="pg-header-right">
          <button
            className="btn"
            disabled={!applied || !!dlBusy}
            onClick={() => void downloadCsv('unique', 'deposit')}
            title="Excel CSV: UPI/VPA + wallets criminals used to COLLECT deposits in this date range (one row per address)"
          >
            {dlBusy === 'unique' ? 'Preparing CSV…' : '⬇ Deposit CSV'}
          </button>
          <button
            className="btn"
            disabled={!applied || !!dlBusy}
            onClick={() => void downloadCsv('unique', 'withdrawal')}
            title="Excel CSV: bank accounts + wallets used to PAY gamblers in this date range (one row per address)"
          >
            {dlBusy === 'unique' ? 'Preparing CSV…' : '⬇ Withdrawal CSV'}
          </button>
          {pdfDownloadButton}
        </div>
      </div>

      <div className="st-panel oq-panel">
        <div className="oq-grid oq-grid-datetime">
          <label className="oq-field">
            <span className="tiny dim">From date (UTC)</span>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </label>
          <label className="oq-field">
            <span className="tiny dim">From time (UTC)</span>
            <input type="time" value={fromTime} onChange={(e) => setFromTime(e.target.value)} />
          </label>
          <label className="oq-field">
            <span className="tiny dim">To date (UTC)</span>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </label>
          <label className="oq-field">
            <span className="tiny dim">To time (UTC)</span>
            <input type="time" value={toTime} onChange={(e) => setToTime(e.target.value)} />
          </label>
          <div className="oq-field oq-presets-field">
            <span className="tiny dim">Quick range</span>
            <div className="oq-presets">
              <button type="button" className="ex-chip" onClick={() => setPreset(1)}>Today</button>
              <button type="button" className="ex-chip" onClick={() => setPreset(7)}>7 days</button>
              <button type="button" className="ex-chip" onClick={() => setPreset(30)}>30 days</button>
              <button type="button" className="ex-chip" onClick={setAllDay} title="Reset times to full days 00:00 → 23:59 UTC">All day</button>
            </div>
          </div>
        </div>
        <div className="tiny dim" style={{ marginTop: 8 }}>
          Times are UTC — IST = UTC + 5:30 (e.g. 08:22 UTC = 13:52 IST). Leave {ALL_DAY_FROM} → {ALL_DAY_TO} for
          full days. Current selection: {describeRange(currentSinceUntil().since, currentSinceUntil().until)}.
        </div>

        <div className="oq-seg">
          <span className="tiny dim">Source folder</span>
          <div className="oq-tabs" role="tablist">
            {FOLDERS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                className={'oq-tab' + (folder === f.id ? ' oq-tab-on' : '')}
                title={f.hint}
                onClick={() => pickFolder(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="oq-seg">
          <span className="tiny dim">Money side</span>
          <div className="oq-tabs" role="tablist">
            {SIDES.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                className={'oq-tab' + (direction === s.id ? ' oq-tab-on' : '')}
                title={s.hint}
                onClick={() => pickDirection(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="oq-seg">
          <span className="tiny dim">Address type</span>
          <div className="oq-tabs" role="tablist">
            {RAILS.map((r) => (
              <button
                key={r.id}
                type="button"
                role="tab"
                className={'oq-tab' + (railType === r.id ? ' oq-tab-on' : '')}
                onClick={() => pickRail(r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {railType === 'crypto_wallet' && (
          <label className="oq-field oq-chain-filter">
            <span className="tiny dim">Tronscan status</span>
            <select
              value={chainFilter}
              onChange={(e) => pickChain(e.target.value as ChainFilter)}
              title="Filter wallets by on-chain transaction verification state"
            >
              {CHAIN_FILTERS.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </label>
        )}

        <label className="oq-field" style={{ marginTop: 10 }}>
          <span className="tiny dim">Optional search</span>
          <input
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="VPA, account, wallet, UTR, holder…"
            onKeyDown={(e) => { if (e.key === 'Enter') apply() }}
          />
        </label>

        <div className="oq-actions">
          <span className="tiny dim">{folderHint}</span>
          <button className="btn btn-primary" disabled={busy} onClick={apply}>
            {busy ? 'Applying…' : 'Apply'}
          </button>
          {applied && (view === 'slips' && applied.rail_type === 'crypto_wallet' ? pdfDownloadButton : (
            <button
              className="btn"
              disabled={!!dlBusy || busy}
              onClick={() => void downloadCsv(view)}
              title="Excel CSV of every row matching this date range, folder and address type — not just this page"
            >
              {dlBusy === view ? 'Preparing CSV…' : `⬇ Download this result as CSV`}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="money-error">Query failed: {error}</div>}
      {(pdfBusy || pdfNote) && <div className="st-panel small" role="status" style={{ marginBottom: 12 }}>{pdfBusy ? pdfProgress : pdfNote}</div>}

      {!applied && !error && (
        <div className="dp-empty">
          <div className="dp-empty-icon">📅</div>
          Set dates + times (UTC), pick All or a source folder, then UPI / bank / wallet, then Apply.
        </div>
      )}

      {applied && data && (
        <div style={busy ? { opacity: 0.55, pointerEvents: 'none' } : undefined}>
          <div className="st-cards money-cards" style={{ gridTemplateColumns: 'repeat(3, minmax(140px, 1fr))' }}>
            <div className="st-card st-card-accent">
              <div className="st-card-label">{view === 'unique' ? railColLabel(applied.rail_type) : 'Matching slips'}</div>
              <div className="st-card-value accent">{total.toLocaleString()}</div>
              <div className="tiny dim">{describeRange(applied.since, applied.until)} · {FOLDERS.find((f) => f.id === applied.folder)?.label}</div>
            </div>
            {applied.rail_type === 'crypto_wallet' && view === 'unique' ? (
              <>
                <div className="st-card">
                  <div className="st-card-label">Image slips (deduplicated)</div>
                  <div className="st-card-value">{(uniques?.image_hits ?? 0).toLocaleString()}</div>
                  <div className="tiny dim">{(uniques?.decoded_wallets ?? 0).toLocaleString()} addresses · same census as Crypto wallets</div>
                </div>
                <div className="st-card">
                  <div className="st-card-label">OCR payment slips</div>
                  <div className="st-card-value">{(data.transactions ?? 0).toLocaleString()}</div>
                  <div className="tiny dim">{uniques?.duplicates_removed ?? 0} duplicate copies grouped; originals retained.</div>
                </div>
              </>
            ) : (
              <>
                <div className="st-card">
                  <div className="st-card-label">Slips in window</div>
                  <div className="st-card-value">{(data.transactions ?? 0).toLocaleString()}</div>
                </div>
                <div className="st-card st-card-money">
                  <div className="st-card-label">Amount linked</div>
                  <div className="st-card-value money">{fmtINR(data.sum_amount_inr)}</div>
                </div>
              </>
            )}
          </div>

          <div className="oq-tabs" style={{ marginBottom: 10 }} role="tablist">
            <button type="button" className={'oq-tab' + (view === 'unique' ? ' oq-tab-on' : '')} onClick={() => pickView('unique')}>
              Unique addresses
            </button>
            <button type="button" className={'oq-tab' + (view === 'slips' ? ' oq-tab-on' : '')} onClick={() => pickView('slips')}>
              {applied.rail_type === 'crypto_wallet' ? 'Deduplicated slips' : 'Every slip'}
            </button>
          </div>

          <div className="oq-dl-bar">
            <div>
              <strong>{applied.rail_type === 'crypto_wallet' ? 'Download transactions and evidence' : 'Download what you are viewing'}</strong>
              <div className="tiny dim">
                {FOLDERS.find((f) => f.id === applied.folder)?.label} · {RAILS.find((r) => r.id === applied.rail_type)?.label} · {describeRange(applied.since, applied.until)}
                {' · '}{applied.rail_type === 'crypto_wallet' ? 'Transactions CSV includes every matching deduplicated transaction / distinct slip across all pages. Unavailable hashes remain blank; verification status is included.' : `CSV has all ${total.toLocaleString()} ${view === 'unique' ? 'addresses' : 'slips'}, not only this page of ${limit}`}
                {view === 'slips' && !!slips?.duplicates_removed && ` · ${slips.duplicates_removed} duplicate copies grouped; originals retained`}
              </div>
            </div>
            <div className="oq-dl-btns">
              {applied.rail_type === 'crypto_wallet' && <button
                className="btn btn-primary"
                disabled={!!dlBusy || total === 0}
                onClick={() => void downloadCsv('slips')}
              >
                {dlBusy === 'slips' ? 'Preparing CSV…' : `⬇ Transactions CSV${view === 'slips' ? ` · ${total.toLocaleString()}` : ''}`}
              </button>}
              {(applied.rail_type !== 'crypto_wallet' || view === 'unique') && <button
                className="btn btn-primary"
                disabled={!!dlBusy || total === 0}
                onClick={() => void downloadCsv(view)}
              >
                {dlBusy === view
                  ? 'Preparing CSV…'
                  : `⬇ ${view === 'unique' ? 'Unique addresses CSV' : 'CSV'} · ${total.toLocaleString()} ${view === 'unique' ? 'addresses' : 'slips'}`}
              </button>}
              {applied.rail_type === 'crypto_wallet' || view === 'unique' ? pdfDownloadButton : <button
                className="btn"
                disabled={!!dlBusy}
                onClick={() => void downloadCsv('unique')}
              >
                {dlBusy && dlBusy !== view
                  ? 'Preparing CSV…'
                  : 'CSV · unique addresses'}
              </button>
              }
            </div>
          </div>

          <section className="money-section">
            <div className="money-section-head">
              <div>
                <strong>{view === 'unique' ? 'One row per address' : applied.rail_type === 'crypto_wallet' ? 'One representative per transaction / distinct slip' : 'Every matching slip'}</strong>
                <div className="tiny dim">
                  {view === 'unique'
                    ? 'Click a row to open deduplicated source slips. Original copies remain available as grouped references.'
                    : applied.rail_type === 'crypto_wallet' ? 'Verified transaction hashes and exact content identify duplicates. Different transactions to the same wallet remain separate.' : 'Evidence pack. CSV includes object path, UTR and timestamps.'}
                </div>
              </div>
            </div>
            <div className="dp-table-wrap">
              {view === 'unique' ? (
                <table className="dp-table">
                  <thead>
                    <tr>
                      <th>{railColLabel(applied.rail_type)}</th>
                      {applied.rail_type !== 'crypto_wallet' && <th>UTR</th>}
                      {applied.rail_type !== 'upi' && <th>{applied.rail_type === 'bank_account' ? 'Holder / IFSC' : 'Network'}</th>}
                      {applied.rail_type === 'crypto_wallet' && <th>Transaction hash</th>}
                      {applied.rail_type === 'crypto_wallet' && <th className="num">Image hits</th>}
                      <th className="num">{applied.rail_type === 'crypto_wallet' ? 'OCR slips' : 'Slips'}</th>
                      {applied.rail_type !== 'crypto_wallet' && <th className="num">Amount</th>}
                      <th>First seen</th>
                      <th>Last seen</th>
                      <th>Sample object</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(uniques?.items ?? []).map((r, i) => {
                      const utrs = previewJoined(r.utrs)
                      const open = openRail === r.rail_id
                      return (
                      <Fragment key={`${r.rail_type}:${r.rail_id}:${i}`}>
                      <tr
                        className={'oq-unique-row' + (open ? ' oq-unique-row-on' : '')}
                        onClick={(e) => {
                          if (clickOnControl(e.target)) return
                          toggleRow(r.rail_id)
                        }}
                        title="Click to list every source image for this address"
                      >
                        <td className="mono money-rail">
                          <span className="oq-chevron">{open ? '▼' : '▶'}</span>
                          {r.rail_id}
                          {!!r.duplicate_count && <div className="tiny dim">{r.duplicate_count} duplicate copies grouped</div>}
                          {(r as any).rail_quality && (r as any).rail_quality !== 'full' && (
                            <span
                              className="tiny dim"
                              style={{ marginLeft: 6, border: '1px solid currentColor', borderRadius: 4, padding: '0 4px' }}
                              title={
                                (r as any).rail_quality === 'masked'
                                  ? 'Masked phone: full number hidden on slip — resolve via shared UTRs'
                                  : (r as any).rail_quality === 'partial'
                                    ? 'Truncated read: incomplete handle — volume indicator, not a proven identity'
                                    : 'OCR garble: not a usable identifier'
                              }
                            >
                              {(r as any).rail_quality}
                            </span>
                          )}
                          {applied.rail_type === 'crypto_wallet' && r.rail_id && (
                            <div className="tiny">
                              <a href={arkhamAddressUrl(r.rail_id)} target="_blank" rel="noreferrer">Arkham ↗</a>
                              {' · '}
                               <a href={bestTronscanUrl(r.rail_id) ?? '#'} target="_blank" rel="noreferrer">Tronscan ↗</a>
                               {' · '}
                               <a href={traceDeskAddressUrl(r.rail_id)} target="_blank" rel="noopener noreferrer">TraceDesk ↗</a>
                            </div>
                          )}
                        </td>
                        {applied.rail_type !== 'crypto_wallet' && (
                          <td className="mono small" title={utrs.title || undefined}>
                            {utrs.text || '—'}
                            {utrs.extra > 0 ? <span className="tiny dim"> +{utrs.extra}</span> : null}
                          </td>
                        )}
                        {applied.rail_type !== 'upi' && (
                          <td>
                            {applied.rail_type === 'crypto_wallet' ? (
                              <div className="tiny dim mono">{r.network || '—'}</div>
                            ) : (
                              <>
                                <div>{r.account_holder || '—'}</div>
                                <div className="tiny dim mono">{r.ifsc || r.network || ''}</div>
                              </>
                            )}
                          </td>
                        )}
                        {applied.rail_type === 'crypto_wallet' && (
                          <td><ChainCell row={r} /></td>
                        )}
                        {applied.rail_type === 'crypto_wallet' && (
                          <td className="num">{(r.image_hits ?? 0).toLocaleString()}</td>
                        )}
                        <td className="num">{r.slips.toLocaleString()}</td>
                        {applied.rail_type !== 'crypto_wallet' && (
                          <td className="num money">{r.amount_inr != null ? fmtINR(r.amount_inr) : '—'}</td>
                        )}
                        <td className="small dim">{r.first_seen ? fmtTime(r.first_seen) : '—'}</td>
                        <td className="small dim">{r.last_seen ? fmtTime(r.last_seen) : '—'}</td>
                        <td>
                          {r.has_object ? (
                            <a href={objectUrl(r.sample_key)} target="_blank" rel="noreferrer" title={r.sample_key}>
                              {shortKey(r.sample_key, 28)}
                            </a>
                          ) : <span className="tiny dim">—</span>}
                        </td>
                      </tr>
                      {open && (
                        <tr className="oq-hits-row">
                          <td colSpan={span}>
                            <div className="oq-hits-box">
                              <div className="oq-hits-head">
                                <div>
                                  <strong>
                                    {hitsBusy
                                      ? 'Loading source files…'
                                      : `${(hits?.rows_total ?? 0).toLocaleString()} distinct slip${(hits?.rows_total ?? 0) === 1 ? '' : 's'}`}
                                  </strong>
                                  <div className="tiny dim">
                                    {hits?.source_files_total ?? 0} source files · {hits?.duplicates_removed ?? 0} duplicate copies grouped. No originals deleted.
                                  </div>
                                </div>
                                <button type="button" className="btn" onClick={() => toggleRow(r.rail_id)}>Close</button>
                              </div>
                              {hitsErr && <div className="money-error">Could not load sources: {hitsErr}</div>}
                              {!hitsBusy && !hitsErr && (hits?.items ?? []).length === 0 && (
                                <div className="tiny dim">No source objects for this address in this window.</div>
                              )}
                              {!hitsBusy && (hits?.items ?? []).length > 0 && (
                                <table className="oq-hits-inner">
                                  <thead>
                                    <tr>
                                      <th>Source object</th>
                                      <th>Folder</th>
                                      <th>Origin</th>
                                      <th>Object time</th>
                                      <th>Indexed</th>
                                      <th className="num">Amount</th>
                                      <th className="oq-hits-utr">UTR</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {(hits?.items ?? []).map((h, hi) => (
                                      <tr key={`${h.source_key}:${hi}`}>
                                        <td className="wrap mono">
                                          {h.has_object ? (
                                            <a href={objectUrl(h.source_key)} target="_blank" rel="noreferrer" title={h.source_key}>
                                              {h.source_key}
                                            </a>
                                          ) : <span className="tiny dim">{h.source_key || 'reference'}</span>}
                                          {!!h.duplicate_count && <details className="tiny dim"><summary>{h.duplicate_count} duplicate copies grouped</summary>{h.source_keys?.filter((key) => key !== h.source_key).map((key) => <div key={key}><a href={objectUrl(key)} target="_blank" rel="noreferrer">{key}</a></div>)}</details>}
                                        </td>
                                        <td className="mono">{h.folder || '—'}</td>
                                        <td>{h.origin_label || 'source'}</td>
                                        <td className="small dim">{h.last_modified ? fmtIST(h.last_modified) : '—'}</td>
                                        <td className="small dim">{h.seen_utc ? fmtIST(h.seen_utc) : '—'}</td>
                                        <td className="num money">{h.amount_inr != null ? fmtINR(h.amount_inr) : '—'}</td>
                                        <td className="mono small oq-hits-utr">{h.utr || '—'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                      )
                    })}
                    {(uniques?.items ?? []).length === 0 && (
                      <tr><td colSpan={8} className="dim">No addresses matched these filters.</td></tr>
                    )}
                  </tbody>
                </table>
              ) : (
                <table className="dp-table">
                  <thead>
                    <tr>
                      <th>Bucket time</th>
                      <th>Indexed</th>
                      <th className="num">Amount</th>
                      <th>UTR</th>
                      <th>{railColLabel(applied.rail_type)}</th>
                      {applied.rail_type === 'crypto_wallet' && <th>Transaction hash</th>}
                      {applied.rail_type !== 'upi' && <th>{applied.rail_type === 'bank_account' ? 'Holder / IFSC' : 'Network'}</th>}
                      <th>Source object</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(slips?.items ?? []).map((r, i) => (
                      <tr key={`${r.source_key}:${r.rail_id}:${i}`}>
                        <td className="small dim" title={r.last_modified}>{r.last_modified ? fmtTime(r.last_modified) : '—'}</td>
                        <td className="small dim" title={r.seen_utc || ''}>{r.seen_utc ? fmtTime(r.seen_utc) : '—'}</td>
                        <td className="num money">{r.amount_inr != null ? fmtINR(r.amount_inr) : '—'}</td>
                        <td className="mono small">{r.utr || '—'}</td>
                        <td className="mono money-rail">
                          {r.rail_id || 'unresolved'}
                          {r.rail_id_raw && r.rail_id_raw !== r.rail_id && (
                            <div className="tiny dim mono" title="Raw OCR value (preserved as evidence)">
                              OCR: {r.rail_id_raw}
                            </div>
                          )}
                        </td>
                        {applied.rail_type === 'crypto_wallet' && (
                          <td><ChainCell row={r} /></td>
                        )}
                        {applied.rail_type !== 'upi' && (
                          <td>
                            <div>{r.account_holder || '—'}</div>
                            <div className="tiny dim mono">{r.ifsc || r.network || ''}</div>
                          </td>
                        )}
                        <td>
                          {r.has_object ? (
                            <a href={objectUrl(r.source_key)} target="_blank" rel="noreferrer" title={r.source_key}>
                              {shortKey(r.source_key, 28)}
                            </a>
                          ) : <span className="tiny dim">reference</span>}
                          {!!r.duplicate_count && <details className="tiny dim"><summary>{r.duplicate_count} duplicate copies grouped</summary>{r.source_keys?.filter((key) => key !== r.source_key).map((key) => <div key={key}><a href={objectUrl(key)} target="_blank" rel="noreferrer">{key}</a></div>)}</details>}
                        </td>
                      </tr>
                    ))}
                    {(slips?.items ?? []).length === 0 && (
                      <tr><td colSpan={8} className="dim">No slips matched these filters.</td></tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          <div className="ex-pagination">
            <button className="ex-page-btn" disabled={page === 0 || busy || !!dlBusy} onClick={() => applied && run(applied, page - 1)}>{busy ? 'Loading…' : '← Prev'}</button>
            <span className="ex-page-info">page {page + 1} · {total.toLocaleString()} {view === 'unique' ? 'addresses' : 'slips'}{busy ? ' · loading…' : ''} · {applied.rail_type === 'crypto_wallet' ? 'PDF includes deduplicated images across the selected range' : 'CSV downloads every matching row'}</span>
            <button className="ex-page-btn" disabled={busy || !!dlBusy || (page + 1) * limit >= total} onClick={() => applied && run(applied, page + 1)}>{busy ? 'Loading…' : 'Next →'}</button>
          </div>
        </div>
      )}
    </>
  )
}
