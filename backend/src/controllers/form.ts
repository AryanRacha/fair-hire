import type { Request, Response } from "express";
import type { AuthRequest } from "../middlewares/auth.js";
import Form from "../models/Form.js";
import Candidate from "../models/Candidate.js";
import cloudinary from "../utils/cloudinary.js";
import { screenCandidate, screenBatch } from "../utils/mlService.js";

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

        const updated = await Form.findOneAndUpdate(
            { _id: formId },
            { $set: { ...req.body } },
            { new: true },
        );
        if (!updated) {
            res.status(404).json({ message: "Form not found or unauthorized" });
            return;
        }
        res.json(updated);

        // If requirements changed, rescore candidates concurrently in the background.
        if (skills || year_of_experience !== undefined || education) {
            void (async () => {
                try {
                    const candidates = await Candidate.find({ formId: updated._id });
                    const results = await screenBatch(
                        candidates.map((c) => ({ resumeUrl: c.resumeUrl, requirements: updated.requirements })),
                    );
                    await Promise.all(
                        candidates.map(async (candidate, idx) => {
                            const mlResult = results[idx];
                            candidate.matchScore = mlResult.xgboost_rank;
                            candidate.fitScore = mlResult.fit_score;
                            candidate.fitBreakdown = mlResult.fit_breakdown;
                            candidate.limeData = mlResult.lime_data;
                            await candidate.save();
                        }),
                    );
                } catch {
                    // swallow background rescore errors
                }
            })();
        }
        
    } catch (error) {
        res.status(500).json({ message: "Server error", error });
    }
};

export const exportFormCandidates = async (req: Request, res: Response): Promise<void> => {
    try {
        const candidates = await Candidate.find({ formId: req.params.formId }).lean();
        res.json({
            formId: req.params.formId,
            exportedAt: new Date().toISOString(),
            candidates: candidates.map((c) => ({
                name: c.name,
                email: c.email,
                resumeUrl: c.resumeUrl,
                matchScore: c.matchScore,
                fitScore: c.fitScore,
            })),
        });
    } catch (error) {
        res.status(500).json({ message: "Export failed", error });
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
