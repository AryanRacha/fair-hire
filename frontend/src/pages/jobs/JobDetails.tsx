import { useParams, useNavigate } from "react-router-dom"
import { Button } from "../../components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card"
import { ArrowLeft, Download, Share2, Loader2, Trash2, Edit, Check, X, Users, TrendingUp, CheckCircle2, XCircle, Clock } from "lucide-react"
import { useState, useEffect, useMemo } from "react"
import { api } from "../../lib/api"
import { Input } from "../../components/ui/input"
import { Label } from "../../components/ui/label"

// ── Helpers ──────────────────────────────────────────────────────────────────

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime()
  const days = Math.floor(diff / 86400000)
  if (days === 0) return "Today"
  if (days === 1) return "Yesterday"
  if (days < 30) return `${days}d ago`
  const months = Math.floor(days / 30)
  return `${months}mo ago`
}

function scoreColor(score: number) {
  if (score >= 70) return { text: "text-emerald-600", bg: "bg-emerald-50", border: "border-emerald-200", bar: "#10b981" }
  if (score >= 50) return { text: "text-amber-600", bg: "bg-amber-50", border: "border-amber-200", bar: "#f59e0b" }
  return { text: "text-red-500", bg: "bg-red-50", border: "border-red-200", bar: "#f87171" }
}

const STATUS_CONFIG = {
  pending:     { label: "Pending",     color: "bg-slate-100 text-slate-600 border-slate-200",   dot: "bg-slate-400" },
  shortlisted: { label: "Shortlisted", color: "bg-emerald-50 text-emerald-700 border-emerald-200", dot: "bg-emerald-500" },
  rejected:    { label: "Rejected",    color: "bg-red-50 text-red-600 border-red-200",           dot: "bg-red-400" },
}

// ── LIME Bar ─────────────────────────────────────────────────────────────────

function LimeBar({ limeData }: { limeData: { label: string; weight: number; positive: boolean }[] }) {
  if (!limeData || limeData.length === 0) return null
  const maxAbs = Math.max(...limeData.map(d => Math.abs(d.weight)), 0.001)

  return (
    <div className="mt-4 pt-4 border-t border-slate-100">
      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
        🧠 AI Decision Drivers <span className="font-normal text-slate-300">(LIME Explainability)</span>
      </div>
      <div className="space-y-1.5">
        {limeData.map((d, i) => {
          const pct = Math.abs(d.weight) / maxAbs * 100
          return (
            <div key={i} className="flex items-center gap-2 text-[11px]">
              <span className="w-32 text-slate-500 font-medium truncate shrink-0">{d.label}</span>
              <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${d.positive ? "bg-emerald-400" : "bg-red-400"}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className={`w-10 text-right font-bold ${d.positive ? "text-emerald-600" : "text-red-500"}`}>
                {d.positive ? "+" : ""}{(d.weight * 100).toFixed(0)}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Status Badge (clickable) ──────────────────────────────────────────────────

function StatusBadge({ candidateId, formId, status, onChange }: {
  candidateId: string; formId: string; status: string; onChange: (id: string, s: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const cfg = STATUS_CONFIG[status as keyof typeof STATUS_CONFIG] || STATUS_CONFIG.pending

  const select = async (s: string) => {
    setOpen(false)
    if (s === status) return
    setSaving(true)
    try {
      await api.updateCandidateStatus(formId, candidateId, s as any)
      onChange(candidateId, s)
    } catch { /* silent */ }
    finally { setSaving(false) }
  }

  return (
    <div className="relative">
      <button
        onClick={() => setOpen(o => !o)}
        disabled={saving}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-opacity ${cfg.color} ${saving ? "opacity-50" : "hover:opacity-80"}`}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
        {saving ? "Saving…" : cfg.label}
      </button>
      {open && (
        <div className="absolute left-0 top-7 z-20 bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden min-w-[130px]">
          {Object.entries(STATUS_CONFIG).map(([key, c]) => (
            <button
              key={key}
              onClick={() => select(key)}
              className={`w-full text-left px-3 py-2 text-[12px] font-medium flex items-center gap-2 hover:bg-slate-50 ${key === status ? "bg-slate-50 font-bold" : ""}`}
            >
              <span className={`w-2 h-2 rounded-full ${c.dot}`} />
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Main Component ────────────────────────────────────────────────────────────

export default function JobDetails() {
  const { id } = useParams()
  const navigate = useNavigate()

  const [job, setJob] = useState<any>(null)
  const [candidates, setCandidates] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  // Edit state
  const [isEditing, setIsEditing] = useState(false)
  const [editData, setEditData] = useState({ title: "", skills: "", yearOfExperience: 0, education: "" })

  // Filter state
  const [minScore, setMinScore] = useState(0)
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "shortlisted" | "rejected">("all")

  // ── Data fetching ──────────────────────────────────────────────────────────
  useEffect(() => {
    const fetchData = async () => {
      try {
        if (!id) return
        const [jobData, candidatesData] = await Promise.all([api.getFormById(id), api.getCandidates(id)])
        setJob(jobData)
        setCandidates(candidatesData)
      } catch (err: any) {
        setError(err.message || "Failed to fetch job details")
      } finally {
        setLoading(false)
      }
    }
    fetchData()
  }, [id])

  // ── Derived / filtered list ────────────────────────────────────────────────
  const filtered = useMemo(() => candidates.filter(c => {
    if (c.matchScore < minScore) return false
    if (statusFilter !== "all" && c.status !== statusFilter) return false
    return true
  }), [candidates, minScore, statusFilter])

  // ── Handlers ───────────────────────────────────────────────────────────────
  const handleStatusChange = (candidateId: string, newStatus: string) => {
    setCandidates(prev => prev.map(c => c._id === candidateId ? { ...c, status: newStatus } : c))
  }

  const handleDelete = async () => {
    if (!window.confirm("Permanently delete this job? All candidate data will be lost.")) return
    try {
      if (id) await api.deleteForm(id)
      navigate("/dashboard")
    } catch (err: any) { alert(err.message || "Failed to delete job") }
  }

  const handleEditClick = () => {
    setEditData({
      title: job.title || "",
      skills: job.requirements?.skills?.join(", ") || "",
      yearOfExperience: job.requirements?.experience || 0,
      education: job.requirements?.education?.join(", ") || ""
    })
    setIsEditing(true)
  }

  const handleUpdate = async () => {
    try {
      const skillsArray = editData.skills.split(",").map((s: string) => s.trim()).filter(Boolean)
      const eduArray = editData.education.split(",").map((e: string) => e.trim()).filter(Boolean)
      const updated = await api.updateForm(id!, {
        title: editData.title, skills: skillsArray,
        year_of_experience: Number(editData.yearOfExperience), education: eduArray
      })
      setJob(updated)
      setIsEditing(false)
    } catch (err: any) { alert(err.message || "Failed to update job") }
  }

  // ── Loading / Error ────────────────────────────────────────────────────────
  if (loading) return (
    <div className="flex justify-center items-center h-screen w-full">
      <Loader2 className="w-10 h-10 animate-spin text-slate-400" />
    </div>
  )

  if (error || !job) return (
    <div className="container mx-auto py-8 px-4 text-center">
      <div className="bg-red-50 text-red-600 border border-red-200 p-6 rounded-xl inline-block font-medium">{error || "Job not found"}</div>
      <div className="mt-4"><Button onClick={() => navigate("/dashboard")} variant="outline">Back to Dashboard</Button></div>
    </div>
  )

  // ── Sidebar stats ──────────────────────────────────────────────────────────
  const total = candidates.length
  const shortlisted = candidates.filter(c => c.status === "shortlisted").length
  const rejected = candidates.filter(c => c.status === "rejected").length
  const pending = candidates.filter(c => c.status === "pending").length

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-slate-50/50">
      <div className="container mx-auto py-8 px-4 max-w-7xl">

        {/* ── Page header ── */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-8">
          <div className="flex-1 max-w-2xl">
            <Button variant="ghost" className="mb-3 -ml-4 text-slate-500 hover:text-slate-900 font-medium" onClick={() => navigate("/dashboard")}>
              <ArrowLeft className="w-4 h-4 mr-2" /> Back to Dashboard
            </Button>
            {!isEditing ? (
              <>
                <h1 className="text-3xl font-bold tracking-tight text-slate-900">{job.title}</h1>
                <p className="text-slate-500 mt-1.5 font-medium">{job.createdBy?.companyName || "Your Company"} • Created {timeAgo(job.createdAt)}</p>
              </>
            ) : (
              <div className="space-y-4 bg-white p-6 rounded-xl border border-indigo-100 shadow-sm">
                <div className="space-y-2">
                  <Label className="text-slate-700 font-semibold">Job Title</Label>
                  <Input value={editData.title} onChange={e => setEditData({ ...editData, title: e.target.value })} className="bg-slate-50 border-slate-200" />
                </div>
                <div className="space-y-2">
                  <Label className="text-slate-700 font-semibold">Required Skills <span className="text-slate-400 font-normal">(comma separated)</span></Label>
                  <Input value={editData.skills} onChange={e => setEditData({ ...editData, skills: e.target.value })} className="bg-slate-50 border-slate-200" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label className="text-slate-700 font-semibold">Min Experience (yrs)</Label>
                    <Input type="number" value={editData.yearOfExperience} onChange={e => setEditData({ ...editData, yearOfExperience: Number(e.target.value) })} className="bg-slate-50 border-slate-200" />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-slate-700 font-semibold">Education</Label>
                    <Input value={editData.education} onChange={e => setEditData({ ...editData, education: e.target.value })} className="bg-slate-50 border-slate-200" />
                  </div>
                </div>
                <div className="flex gap-2 pt-2">
                  <Button onClick={handleUpdate} className="bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm"><Check className="w-4 h-4 mr-2" /> Save Changes</Button>
                  <Button variant="outline" onClick={() => setIsEditing(false)} className="border-slate-300 text-slate-600"><X className="w-4 h-4 mr-2" /> Cancel</Button>
                </div>
              </div>
            )}
          </div>

          {!isEditing && (
            <div className="flex flex-wrap gap-2.5">
              <Button variant="outline" className="h-10 border-slate-300 shadow-sm" onClick={handleEditClick}>
                <Edit className="w-4 h-4 mr-2" /> Edit
              </Button>
              <Button variant="outline" className="h-10 border-red-200 text-red-600 hover:bg-red-50 hover:border-red-300 shadow-sm" onClick={handleDelete}>
                <Trash2 className="w-4 h-4 mr-2" /> Delete
              </Button>
              <Button variant="outline" className="h-10 border-slate-300 shadow-sm" onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/apply/${id}`); alert("Link copied!") }}>
                <Share2 className="w-4 h-4 mr-2" /> Share Link
              </Button>
            </div>
          )}
        </div>

        {/* ── Main layout ── */}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">

          {/* ── Candidate list (3 cols) ── */}
          <div className="lg:col-span-3 space-y-4">

            {/* Filter bar */}
            <Card className="border-slate-200 shadow-sm">
              <CardContent className="p-4">
                <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
                  {/* Status tabs */}
                  <div className="flex gap-1 bg-slate-100 rounded-lg p-1">
                    {(["all", "pending", "shortlisted", "rejected"] as const).map(s => (
                      <button
                        key={s}
                        onClick={() => setStatusFilter(s)}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold capitalize transition-all ${statusFilter === s ? "bg-white shadow-sm text-slate-900" : "text-slate-500 hover:text-slate-700"}`}
                      >
                        {s === "all" ? `All (${total})` : s === "pending" ? `Pending (${pending})` : s === "shortlisted" ? `Shortlisted (${shortlisted})` : `Rejected (${rejected})`}
                      </button>
                    ))}
                  </div>

                  {/* Score slider */}
                  <div className="flex items-center gap-3 min-w-[240px]">
                    <span className="text-xs font-semibold text-slate-500 shrink-0">Min Score</span>
                    <input
                      type="range" min="0" max="100" step="5"
                      value={minScore}
                      onChange={e => setMinScore(Number(e.target.value))}
                      className="flex-1 h-1.5 accent-indigo-600 cursor-pointer"
                    />
                    <span className={`text-xs font-bold w-8 text-right ${minScore > 0 ? "text-indigo-600" : "text-slate-400"}`}>{minScore > 0 ? `${minScore}%` : "Off"}</span>
                  </div>
                </div>

                {/* Result count */}
                <div className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
                  Showing <span className="font-bold text-slate-700">{filtered.length}</span> of <span className="font-bold text-slate-700">{total}</span> candidates
                  {minScore > 0 && <span className="ml-1 text-indigo-500 font-medium">· score ≥ {minScore}%</span>}
                  {statusFilter !== "all" && <span className="ml-1 text-indigo-500 font-medium">· {statusFilter} only</span>}
                </div>
              </CardContent>
            </Card>

            {/* Candidate cards */}
            {filtered.length === 0 ? (
              <div className="text-center py-16 text-slate-400 border border-dashed border-slate-200 rounded-xl bg-white">
                <Users className="w-10 h-10 mx-auto mb-3 opacity-30" />
                <p className="font-medium text-base">No candidates match the current filters.</p>
                {(minScore > 0 || statusFilter !== "all") && (
                  <button onClick={() => { setMinScore(0); setStatusFilter("all") }} className="mt-2 text-indigo-500 text-sm font-semibold hover:underline">Clear filters</button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {filtered.map((candidate, index) => {
                  const sc = scoreColor(candidate.matchScore || 0)
                  const bd = candidate.fitBreakdown || {}
                  const matchedSkills: string[] = bd.matched_skills || []
                  const missingSkills: string[] = bd.missing_skills || []

                  return (
                    <Card key={candidate._id || index} className="border-slate-200 shadow-sm hover:shadow-md transition-shadow bg-white overflow-hidden">
                      <CardContent className="p-5">
                        <div className="flex flex-col md:flex-row gap-5">

                          {/* Score column */}
                          <div className={`flex flex-col items-center justify-center w-20 shrink-0 rounded-lg border py-3 ${sc.bg} ${sc.border}`}>
                            <span className={`text-3xl font-black leading-none ${sc.text}`}>{Math.round(candidate.matchScore || 0)}</span>
                            <span className={`text-[10px] font-bold uppercase tracking-wider mt-1 ${sc.text} opacity-70`}>Score</span>
                          </div>

                          {/* Main info */}
                          <div className="flex-1 min-w-0">
                            {/* Name + status */}
                            <div className="flex flex-wrap items-center gap-2 mb-1">
                              <span className="font-bold text-lg text-slate-900 leading-none">{candidate.name}</span>
                              {index === 0 && (candidate.matchScore || 0) >= 70 && (
                                <span className="text-[10px] bg-amber-100 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">⭐ Top Match</span>
                              )}
                              <StatusBadge
                                candidateId={candidate._id}
                                formId={id!}
                                status={candidate.status || "pending"}
                                onChange={handleStatusChange}
                              />
                              <span className="ml-auto text-xs text-slate-400 font-medium shrink-0">{timeAgo(candidate.createdAt)}</span>
                            </div>

                            {/* Email */}
                            <p className="text-sm text-slate-500 mb-3">{candidate.email}</p>

                            {/* Score breakdown bars */}
                            {(bd.skills !== undefined || bd.experience !== undefined) && (
                              <div className="grid grid-cols-3 gap-3 mb-3">
                                {[
                                  { label: "Skills", value: bd.skills },
                                  { label: "Experience", value: bd.experience },
                                  { label: "Education", value: bd.education },
                                ].map(({ label, value }) => value !== undefined && (
                                  <div key={label}>
                                    <div className="flex justify-between text-[10px] font-semibold text-slate-500 mb-1">
                                      <span>{label}</span>
                                      <span className={value >= 60 ? "text-emerald-600" : "text-red-500"}>{Math.round(value)}%</span>
                                    </div>
                                    <div className="h-1 bg-slate-100 rounded-full overflow-hidden">
                                      <div className={`h-full rounded-full ${value >= 60 ? "bg-emerald-400" : "bg-red-400"}`} style={{ width: `${value}%` }} />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Skill chips */}
                            {(matchedSkills.length > 0 || missingSkills.length > 0) && (
                              <div className="flex flex-wrap gap-1.5 mb-1">
                                {matchedSkills.map(s => (
                                  <span key={s} className="inline-flex items-center gap-1 text-[11px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full font-medium">
                                    <Check className="w-2.5 h-2.5" /> {s}
                                  </span>
                                ))}
                                {missingSkills.map(s => (
                                  <span key={s} className="inline-flex items-center gap-1 text-[11px] bg-red-50 text-red-500 border border-red-200 px-2 py-0.5 rounded-full font-medium">
                                    <X className="w-2.5 h-2.5" /> {s}
                                  </span>
                                ))}
                              </div>
                            )}

                            {/* LIME bar */}
                            {candidate.limeData && candidate.limeData.length > 0 && (
                              <LimeBar limeData={candidate.limeData} />
                            )}
                          </div>

                          {/* Actions */}
                          <div className="flex md:flex-col gap-2 shrink-0 justify-end">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-9 font-semibold border-slate-200 hover:bg-slate-50 shadow-sm"
                              onClick={() => window.open(candidate.resumeUrl, "_blank")}
                            >
                              <Download className="w-3.5 h-3.5 mr-1.5" /> Resume
                            </Button>
                          </div>

                        </div>
                      </CardContent>
                    </Card>
                  )
                })}
              </div>
            )}
          </div>

          {/* ── Sidebar (1 col) ── */}
          <div className="space-y-4">

            {/* Funnel stats */}
            <Card className="border-slate-200 shadow-sm">
              <CardHeader className="pb-3 pt-5 px-5">
                <CardTitle className="text-sm font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
                  <TrendingUp className="w-4 h-4" /> Applicant Funnel
                </CardTitle>
              </CardHeader>
              <CardContent className="px-5 pb-5 space-y-3">
                {[
                  { label: "Total Applied", value: total, icon: <Users className="w-4 h-4 text-slate-400" /> },
                  { label: "Shortlisted", value: shortlisted, icon: <CheckCircle2 className="w-4 h-4 text-emerald-500" /> },
                  { label: "Pending Review", value: pending, icon: <Clock className="w-4 h-4 text-amber-500" /> },
                  { label: "Rejected", value: rejected, icon: <XCircle className="w-4 h-4 text-red-400" /> },
                ].map(({ label, value, icon }) => (
                  <div key={label} className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm text-slate-600">{icon}{label}</div>
                    <span className="font-bold text-slate-900">{value}</span>
                  </div>
                ))}

                {total > 0 && (
                  <div className="mt-2 pt-2 border-t border-slate-100">
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden flex">
                      <div className="h-full bg-emerald-400 transition-all" style={{ width: `${(shortlisted / total) * 100}%` }} />
                      <div className="h-full bg-amber-300 transition-all" style={{ width: `${(pending / total) * 100}%` }} />
                      <div className="h-full bg-red-400 transition-all" style={{ width: `${(rejected / total) * 100}%` }} />
                    </div>
                    <div className="flex justify-between text-[10px] text-slate-400 mt-1.5 font-medium">
                      <span>Shortlisted</span><span>Pending</span><span>Rejected</span>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Required profile */}
            {job.requirements && (
              <Card className="border-slate-200 shadow-sm">
                <CardHeader className="pb-2 pt-5 px-5">
                  <CardTitle className="text-sm font-bold text-slate-700 uppercase tracking-wider">Job Requirements</CardTitle>
                </CardHeader>
                <CardContent className="px-5 pb-5 space-y-3">
                  <div className="text-sm text-slate-600 space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Experience</span>
                      <span className="font-semibold text-slate-800">{job.requirements.experience || 0} yrs</span>
                    </div>
                    {job.requirements.education?.length > 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-500">Education</span>
                        <span className="font-semibold text-slate-800 text-right text-xs">{job.requirements.education.join(", ")}</span>
                      </div>
                    )}
                  </div>

                  {job.requirements.skills?.length > 0 && (
                    <div>
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">Required Skills</p>
                      <div className="flex flex-wrap gap-1.5">
                        {job.requirements.skills.map((s: string) => (
                          <span key={s} className="text-[11px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full font-medium border border-slate-200">{s}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Ethics note */}
            <div className="text-[11px] text-slate-400 leading-relaxed px-1">
              Rankings are generated using <span className="font-semibold text-slate-500">XGBoost</span> with bias mitigation — candidate age, name, and gender are explicitly excluded from all scoring features. LIME bars show exactly which job-relevant factors influenced each ranking.
            </div>
          </div>

        </div>
      </div>
    </div>
  )
}
