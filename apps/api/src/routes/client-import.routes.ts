
import { Router } from "express";
import multer from "multer";
import { stockroomQueue } from "../queues/stockroom.js";

const router = Router();

const upload = multer({
  dest: "uploads/",
  limits: {
    fileSize: 20 * 1024 * 1024,
  },
});

router.post(
  "/client-import",
  upload.single("file"),
  async (request, response) => {
    try {
      if (!request.file) {
        response.status(400).json({
          error: "Please upload an Excel file",
        });
        return;
      }

      const companyId = process.env.COMPANY_ID;

      if (!companyId) {
        response.status(400).json({
          error: "Company ID is not configured",
        });
        return;
      }

      const job = await stockroomQueue.add("client-data-import", {
        filePath: request.file.path,
        fileName: request.file.originalname,
        companyId,
      });

      response.status(202).json({
        message: "Client import job queued successfully",
        jobId: job.id,
      });
    } catch (error) {
      console.error("Client import upload failed:", error);

      response.status(500).json({
        error: "Could not process client import upload",
      });
    }
  },
);

export default router;
