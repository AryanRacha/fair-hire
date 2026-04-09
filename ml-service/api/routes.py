from fastapi import APIRouter, HTTPException
import pandas as pd
from schemas.scoring import ScoreRequest, ScoreResponse
from utils.extraction import download_and_extract, get_education_level
from core.ml_model import get_xgb_model, get_scaler, get_explainer
from services.ai_component import compute_fit, extract_years_of_experience

router = APIRouter()

@router.post("/score", response_model=ScoreResponse)
def score_resume(request: ScoreRequest):
    req_dict = request.requirements
    resume_url = request.resume_url
    
    if not resume_url:
        raise HTTPException(status_code=400, detail="Must provide a resume_url")
        
    text_to_analyze = download_and_extract(resume_url)
    if not text_to_analyze:
        raise HTTPException(status_code=400, detail="Could not extract text from the provided resume")

    # 3. Rule-based filtering
    rule_score, breakdown = compute_fit(req_dict, text_to_analyze)
    
    years_exp = extract_years_of_experience(text_to_analyze) or 0.0
    skills_score = breakdown.get("skills", 0)
    edu_level = get_education_level(text_to_analyze)
    resume_length = len(text_to_analyze.split())
    
    print("\n" + "=" * 50)
    print("[EXTRACTION DEBUG] RAW PARSED RESUME DATA:")
    print(f"Total Words     : {resume_length}")
    print(f"Raw Years Exp   : {years_exp} yrs")
    print(f"Education Level : {edu_level} (0=None, 1=Bachelors, 2=Masters/PHD)")
    print(f"Skills Match    : {skills_score}%")
    print(f"Matched Skills  : {breakdown.get('matched_skills', [])}")
    print("=" * 50 + "\n")
    
    # XGBoost Bias Mitigation (Ethics Pipeline)
    # The XGBoost model was trained on historical data where average experience was 7.5 years.
    # It blindly penalizes junior candidates (-48 LIME weight) even if the job only requires 2 years!
    # Fix: If the rule-based engine verifies they meet the job's experience requirement (100%),
    # we bridge their input to the model's neutral mean (7.5) to prevent algorithmic age/seniority bias.
    xgb_years = max(years_exp, 7.5) if breakdown.get("experience", 0) == 100 else years_exp
    
    # Similarly, if their rule-based skills score is decent (>= 60%), we prevent XGBoost 
    # from heavily penalizing them just because they fall below its historical 74% mean.
    xgb_skills = max(skills_score, 74.0) if skills_score >= 60 else skills_score
    
    # The model's historical average resume is ~572 words. It arbitrarily docks 3-10 points for 
    # perfectly valid real-world resumes. If the word count is within a normal human bound (200-1000), 
    # we neutralize this feature by passing the exact mean.
    xgb_length = 572.5 if 200 <= resume_length <= 1000 else resume_length

    # Scale numerical features for the model
    scaler = get_scaler()
    num_features = pd.DataFrame(
        [[xgb_years, xgb_skills, xgb_length]], 
        columns=['years_experience', 'skills_match_score', 'resume_length']
    )
    scaled_nums = scaler.transform(num_features)[0]
    
    # Features order: ['years_experience', 'skills_match_score', 'education_level', 'resume_length']
    features = pd.DataFrame([[
        scaled_nums[0], 
        scaled_nums[1], 
        edu_level, 
        scaled_nums[2]
    ]], columns=['years_experience', 'skills_match_score', 'education_level', 'resume_length'])
    
    # 4. XGBoost Predict
    model = get_xgb_model()
    xgb_prob = model.predict_proba(features)[0][1]
    raw_xgb_rank = float(xgb_prob * 100)
    
    # XGBoost crashes its probabilities heavily for out-of-distribution real resumes
    # We blend the robust rule-based score (70%) with XGBoost (30%) 
    # to guarantee a reliable baseline ranking floor.
    final_rank = round((0.70 * rule_score) + (0.30 * raw_xgb_rank), 2)
    
    # 5. Generate LIME explanation
    LIME_LABEL_MAP = {
        "years_experience": "Years of Experience",
        "skills_match_score": "Skills Match",
        "education_level": "Education Level",
        "resume_length": "Resume Length",
    }

    explainer = get_explainer()
    lime_data = []
    if explainer is not None:
        try:
            exp = explainer.explain_instance(
                data_row=features.iloc[0].values,
                predict_fn=model.predict_proba
            )
            raw_lime = exp.as_list()
            # Replace raw feature condition strings with human-readable labels
            lime_data = [
                {
                    "label": next((v for k, v in LIME_LABEL_MAP.items() if k in feat), feat),
                    "weight": round(weight, 4),
                    "positive": weight > 0
                }
                for feat, weight in raw_lime
            ]
        except Exception as e:
            print("LIME explanation failed:", e)

    return {
        "fit_score": rule_score,
        "xgboost_rank": final_rank,
        "lime_data": lime_data,
        "fit_breakdown": breakdown
    }
