import type { Request, Response } from "express";
import type { AuthRequest } from "../middlewares/auth.js";
import Form from "../models/Form.js";
import Candidate from "../models/Candidate.js";
import cloudinary from "../utils/cloudinary.js";
import { screenCandidate } from "../utils/mlService.js";

export const createForm = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { title, skills, year_of_experience, education } = req.body;

        if (!title) {
            res.status(400).json({ message: "Please provide title" });
            return;
        }

        const form = await Form.create({
            title,
            requirements: {
                skills: skills || [],
                experience: year_of_experience || 0,
                education: education || []
            },
            createdBy: req.user!.id,
        });

        res.status(201).json(form);
    } catch (error) {
        res.status(500).json({ message: "Server error", error });
    }
};

export const getForms = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const forms = await Form.find({ createdBy: req.user!.id }).sort({ createdAt: -1 });
        res.json(forms);
    } catch (error) {
        res.status(500).json({ message: "Server error", error });
    }
};

export const getFormById = async (req: Request, res: Response): Promise<void> => {
    try {
        const form = await Form.findById(req.params.formId).populate("createdBy", "companyName");
        if (!form) {
            res.status(404).json({ message: "Form not found" });
            return;
        }
        res.json(form);
    } catch (error) {
        res.status(500).json({ message: "Server error", error });
    }
};

export const updateForm = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const formId = req.params.formId as string;
        const { title, skills, year_of_experience, education } = req.body;
        const form = await Form.findOne({ _id: formId, createdBy: req.user!.id });
        
        if (!form) {
            res.status(404).json({ message: "Form not found or unauthorized" });
            return;
        }

        form.title = title || form.title;
        if (skills || year_of_experience !== undefined || education) {
             form.requirements = {
                 skills: skills || form.requirements.skills,
                 experience: year_of_experience !== undefined ? year_of_experience : form.requirements.experience,
                 education: education || form.requirements.education
             };
        }
        await form.save();
        res.json(form);
        
        // If requirements changed, trigger a background fire-and-forget rescore mission
        if (skills || year_of_experience !== undefined || education) {
            (async () => {
                try {
                    console.log(`[ML Pipeline] Triggering background rescore for job ID: ${formId}...`);
                    const candidates = await Candidate.find({ formId: form._id });
                    
                    for (const candidate of candidates) {
                        try {
                            const mlResult = await screenCandidate(candidate.resumeUrl, form.requirements);
                            candidate.matchScore = mlResult.xgboost_rank;
                            candidate.fitScore = mlResult.fit_score;
                            candidate.fitBreakdown = mlResult.fit_breakdown;
                            candidate.limeData = mlResult.lime_data;
                            await candidate.save();
                            console.log(`[ML Pipeline] \u2714 Updated candidate: ${candidate.email}`);
                        } catch (err: any) {
                            console.error(`[ML Pipeline] \u274C Failed to rescore candidate ${candidate.email}:`, err.message);
                        }
                    }
                    console.log(`[ML Pipeline] Completed background rescoring for job ID: ${formId}`);
                } catch (err) {
                    console.error("[ML Pipeline] Background rescore task crashed", err);
                }
            })();
        }
        
    } catch (error) {
        res.status(500).json({ message: "Server error", error });
    }
};

export const deleteForm = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const formId = req.params.formId as string;
        const form = await Form.findOneAndDelete({ _id: formId, createdBy: req.user!.id });
        if (!form) {
            res.status(404).json({ message: "Form not found or unauthorized" });
            return;
        }
        
        // Cascade delete: Remove files from Cloudinary
        const candidates = await Candidate.find({ formId: form._id });
        const cloudinaryPromises = candidates.map(candidate => {
            if (candidate.resumeUrl) {
                // Parse standard Cloudinary raw URL: https://res.cloudinary.com/<cloud>/raw/upload/v<version>/<public_id>
                const match = candidate.resumeUrl.match(/\/raw\/upload\/(?:v\d+\/)?(.+)$/);
                if (match && match[1]) {
                    const publicId = match[1];
                    return cloudinary.uploader.destroy(publicId, { resource_type: "raw" }).catch(err => {
                        console.error(`Failed to delete Cloudinary file ${publicId}:`, err);
                    });
                }
            }
            return Promise.resolve();
        });
        await Promise.all(cloudinaryPromises);
        
        // Cascade delete: Remove all candidates from DB
        await Candidate.deleteMany({ formId: form._id });
        
        res.json({ message: "Form and associated candidates deleted successfully" });
    } catch (error) {
        res.status(500).json({ message: "Server error", error });
    }
};
