import multer from "multer";
import { BusinessRuleError } from "../../errors/BusinessRuleError";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith("image/")) cb(null, true);
    else cb(new BusinessRuleError("Only image files are allowed"));
  },
});

export const uploadSchoolLogo = upload.single("logo");
