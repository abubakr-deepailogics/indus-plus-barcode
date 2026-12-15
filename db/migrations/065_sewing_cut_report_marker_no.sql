-- Marker No. is entered in Cut Planning and is part of the immutable Sewing
-- Cut Report snapshot for every generated bundle, like Shade and Shrinkage.
IF COL_LENGTH('dbo.SewingCutReport', 'MarkerNo') IS NULL
BEGIN
  ALTER TABLE dbo.SewingCutReport
    ADD MarkerNo NVARCHAR(50) NULL;
END;

-- Backfill existing report rows from their source Cut Planning row (via the
-- allocation's original planning Cut No., which covers shade splits like
-- 5A/5B). Dynamic SQL because the batch compiles before the ALTER above.
EXEC(N'
  UPDATE report
  SET MarkerNo = source.MarkerNo
  FROM dbo.SewingCutReport AS report
  OUTER APPLY (
    SELECT TOP (1) planning.MarkerNo
    FROM dbo.BundleGenerationAllocation AS allocation
    INNER JOIN dbo.CutPlanning AS planning
      ON planning.WorkOrder = allocation.WorkOrder
      AND LOWER(LTRIM(RTRIM(planning.CutNo))) = LOWER(LTRIM(RTRIM(allocation.CutNo)))
      AND (planning.SourceInseam = allocation.SourceInseam
        OR (planning.SourceInseam IS NULL AND allocation.SourceInseam IS NULL))
      AND planning.IsDeleted = 0
    WHERE allocation.BundleGenerationId = report.BundleGenerationId
    ORDER BY allocation.Id
  ) AS source
  WHERE NULLIF(LTRIM(RTRIM(report.MarkerNo)), '''') IS NULL
    AND NULLIF(LTRIM(RTRIM(source.MarkerNo)), '''') IS NOT NULL;
');
