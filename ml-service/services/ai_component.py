"""
Resume Analyzer – Rule-based scoring + Skills/Experience/Education matching
"""

from __future__ import annotations

import re
from typing import Dict, List, Optional, Tuple

from sklearn.preprocessing import StandardScaler



# ----------------------------
# Utility: text normalization
# ----------------------------
def normalize(s: str) -> str:
    s = s.lower()
    s = re.sub(r"[^a-z0-9+.#/\- ]+", " ", s)  # allow tech tokens like c++, .net, node.js
    s = re.sub(r"\s+", " ", s).strip()
    return s


def tokenize(s: str) -> List[str]:
    return normalize(s).split()


# ----------------------------
# Skill lexicon (expand as needed)
# ----------------------------
DEFAULT_SKILLS = {
    "python", "java", "c", "c++", "c#", ".net", "javascript", "typescript", "node.js", "go", "rust", "ruby", "php", "kotlin", "swift", "scala", "bash",
    "react", "angular", "vue", "next.js", "svelte", "django", "flask", "spring", "fastapi", "express.js", "ruby on rails", "nestjs",
    "html", "css", "tailwind", "sass", "bootstrap", "material ui", "redux",
    "sql", "mysql", "postgres", "mongodb", "redis", "elasticsearch", "cassandra", "dynamodb", "mariadb", "firebase", "supabase", "sqlite", "oracle",
    "aws", "azure", "gcp", "docker", "kubernetes", "terraform", "linux", "ci/cd", "ansible", "prometheus", "grafana",
    "pandas", "numpy", "scikit-learn", "tensorflow", "pytorch", "nlp", "llm", "machine learning", "deep learning", "data science", "etl", "airflow",
    "git", "github", "gitlab", "bitbucket", "jira", "agile", "scrum", "figma", "excel", "tableau", "power bi", "postman", "graphql", "rest",
    "data structures", "algorithms", "data structures and algorithms", "object oriented programming", "system design", "database management systems", 
    "relational databases", "operating systems", "computer networks", "artificial intelligence"
}

SKILL_SYNONYMS = {
    "js": "javascript",
    "ts": "typescript",
    "tf": "tensorflow",
    "scikit learn": "scikit-learn",
    "sklearn": "scikit-learn",
    "ml": "machine learning",
    "dl": "deep learning",
    "postgresql": "postgres",
    "reactjs": "react",
    "react.js": "react",
    "node": "node.js",
    "nodejs": "node.js",
    "vuejs": "vue",
    "vue.js": "vue",
    "next": "next.js",
    "nextjs": "next.js",
    "express": "express.js",
    "expressjs": "express.js",
    "nest": "nestjs",
    "rails": "ruby on rails",
    "ror": "ruby on rails",
    "k8s": "kubernetes",
    "google cloud": "gcp",
    "google cloud platform": "gcp",
    "amazon web services": "aws",
    "golang": "go",
    "cpp": "c++",
    "c plus plus": "c++",
    "csharp": "c#",
    "c sharp": "c#",
    "dotnet": ".net",
    ".net core": ".net",
    "github actions": "ci/cd",
    "gitlab ci": "ci/cd",
    "jenkins": "ci/cd",
    "restful": "rest",
    "rest api": "rest",
    "powerbi": "power bi",
    "dsa": "data structures and algorithms",
    "algo": "algorithms",
    "algos": "algorithms",
    "data structure": "data structures",
    "oop": "object oriented programming",
    "oops": "object oriented programming",
    "object-oriented programming": "object oriented programming",
    "dbms": "database management systems",
    "rdbms": "relational databases",
    "os": "operating systems",
    "ai": "artificial intelligence",
    "system architecture": "system design"
}


def canonicalize_skill(tok: str) -> str:
    t = tok.strip().lower()
    t = SKILL_SYNONYMS.get(t, t)
    return t


def extract_skills(text: str, custom_list: Optional[List[str]] = None) -> List[str]:
    """Very light keyword-based skill extraction.
    For production, replace with an NER/section-aware extractor.
    """
    toks = tokenize(text)
    uni = set()

    # Unigrams
    for t in toks:
        c = canonicalize_skill(t)
        if c in DEFAULT_SKILLS:
            uni.add(c)

    # Bigrams for phrases like 'machine learning', 'data science'
    for a, b in zip(toks, toks[1:]):
        bigram = canonicalize_skill(f"{a} {b}")
        if bigram in DEFAULT_SKILLS:
            uni.add(bigram)

    # Add any custom skills provided by the company
    if custom_list:
        normalized_doc = normalize(text)
        for s in custom_list:
            s_norm = canonicalize_skill(s)
            original_lower = s.lower().strip()
            if s_norm in normalized_doc or f" {original_lower} " in f" {normalized_doc} ":
                uni.add(s_norm)

    return sorted(list(uni))


# ----------------------------
# Experience & Education checks
# ----------------------------
YEAR_PATTERN = re.compile(r"(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)", re.I)

import datetime

def extract_years_of_experience(text: str) -> float:
    # 1. Look for explicit strings "X years"
    matches = [float(m.group(1)) for m in YEAR_PATTERN.finditer(text)]
    if matches:
        return max(matches)
        
    # Isolate Experience section if possible to avoid counting college years
    lower_text = text.lower()
    exp_idx = lower_text.find("experience")
    search_text = text
    
    if exp_idx != -1:
        section_text = lower_text[exp_idx + len("experience"):]
        next_sections = [section_text.find(sec) for sec in ["education", "projects", "skills", "certifications", "achievements"] if section_text.find(sec) != -1]
        if next_sections:
            search_text = text[exp_idx : exp_idx + len("experience") + min(next_sections)]
        else:
            search_text = text[exp_idx:]
            
    # Very robust pattern for finding 'MM YYYY - MM YYYY' or 'MAR\'24-MAR\'25' or '2020 - Present'
    EXP_RANGE_PATTERN = re.compile(
        r"\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,'’]*\d{2,4}|\d{4})\s*(?:-|–|to)\s*((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,'’]*\d{2,4}|\d{4}|present|current|now)\b",
        re.I
    )
    
    ranges = EXP_RANGE_PATTERN.findall(search_text)
    
    def parse_yr(s: str) -> int:
        digits = re.search(r"\d{2,4}", s)
        if digits:
            y = int(digits.group())
            return y + 2000 if y < 100 else y
        if "present" in s.lower() or "current" in s.lower() or "now" in s.lower():
            return datetime.datetime.now().year
        return 0
        
    intervals = []
    for r1, r2 in ranges:
        y1 = parse_yr(r1)
        y2 = parse_yr(r2)
        # Ensure year logic is sane
        if 1950 < y1 <= datetime.datetime.now().year + 1 and y2 >= y1:
            intervals.append((y1, max(y2, y1 + 0.5)))
            
    if not intervals:
        return 0.0
        
    # Sort and merge overlapping intervals (e.g. parallel freelance projects)
    intervals.sort(key=lambda x: x[0])
    merged = [intervals[0]]
    for current in intervals[1:]:
        prev = merged[-1]
        if current[0] <= prev[1]:
            merged[-1] = (prev[0], max(prev[1], current[1]))
        else:
            merged.append(current)
            
    total_years = sum((end - start) for start, end in merged)
    return float(round(total_years, 1))

EDU_KEYWORDS = {
    "computer science", "information technology", "data science", "software engineering",
    "electronics", "electrical", "mathematics", "statistics", "ai", "artificial intelligence",
}

DEGREE_KEYWORDS = {"bsc", "b.tech", "btech", "be", "msc", "m.tech", "mtech", "ms", "phd"}


def education_match_score(requirements: dict, resume_text: str) -> int:
    req_edus = [normalize(x) for x in requirements.get("education", [])]
    r = normalize(resume_text)

    has_degree = any(d in r for d in DEGREE_KEYWORDS)
    edu_field_match = any(e in r for e in EDU_KEYWORDS) or any(e in r for e in req_edus)

    if req_edus and edu_field_match and has_degree:
        return 100
    if edu_field_match or has_degree:
        return 70
    return 40


# TF-IDF removed for rule-based stability

# ----------------------------
# Fit analysis (weighted)
# ----------------------------
def compute_fit(requirements: dict, resume_text: str) -> Tuple[float, dict]:
    # Skills score via Jaccard overlap
    req_skills = [canonicalize_skill(s) for s in requirements.get("skills", [])]
    cand_skills = extract_skills(resume_text, custom_list=req_skills)
    set_req, set_cand = set(req_skills), set(cand_skills)
    
    if not set_req:
        skills_score = 50  # Neutral if recruiter specified no skills
    else:
        jacc = len(set_req & set_cand) / len(set_req)
        skills_score = int(round(jacc * 100))

    # Experience score
    req_years = requirements.get("experience")
    cand_years = extract_years_of_experience(resume_text) or 0
    if req_years is None or req_years == 0:
        exp_score = 100
    else:
        # Full score if cand_years >= req_years, else scale linearly down to 40
        if cand_years >= req_years:
            exp_score = 100
        else:
            ratio = max(0.0, cand_years / float(req_years))
            exp_score = int(40 + 60 * ratio)  # min 40 if mentioned but below

    # Education score
    edu_score = education_match_score(requirements, resume_text)

    # Weighted overall (Rule-based specific)
    weights = {"skills": 0.5, "experience": 0.35, "education": 0.15}
    overall = (
            skills_score * weights["skills"]
            + exp_score * weights["experience"]
            + edu_score * weights["education"]
    )

    breakdown = {
        "skills": skills_score,
        "experience": exp_score,
        "education": edu_score,
        "matched_skills": sorted(list(set_req & set_cand)),
        "missing_skills": sorted(list(set_req - set_cand)),
    }

    return round(overall, 2), breakdown



