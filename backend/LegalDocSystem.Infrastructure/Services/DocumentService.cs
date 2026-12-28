using LegalDocSystem.Application.DTOs.Documents;
using LegalDocSystem.Application.Interfaces;
using LegalDocSystem.Domain.Entities;
using LegalDocSystem.Domain.Enums;
using LegalDocSystem.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace LegalDocSystem.Infrastructure.Services
{
    public class DocumentService : IDocumentService
    {
        private const string UploadFailedMessage = "This upload has failed. Please upload the file again.";
        private const string QuotaExceededMessage = "Company storage quota exceeded";

        private readonly ApplicationDbContext _context;
        private readonly IBlobStorageService _blobStorageService;
        private readonly ILogger<DocumentService> _logger;
        private readonly UploadOptions _uploadOptions;

        public DocumentService(
            ApplicationDbContext context,
            IBlobStorageService blobStorageService,
            ILogger<DocumentService> logger,
            IOptions<UploadOptions> uploadOptions)
        {
            _context = context;
            _blobStorageService = blobStorageService;
            _logger = logger;
            _uploadOptions = uploadOptions.Value;
        }

        /// <summary>
        /// Calculates a SAS expiry window based on declared file size.
        /// Formula: Clamp(Min + Ceil(fileSizeMb * minutesPerMb), Min, Max)
        /// </summary>
        private int ComputeSasExpiryMinutes(long fileSizeBytes)
        {
            double fileSizeMb = fileSizeBytes / (1024.0 * 1024.0);
            int computed = _uploadOptions.MinExpiryMinutes + (int)(fileSizeMb * _uploadOptions.ExpiryMinutesPerMb);
            return Math.Clamp(computed, _uploadOptions.MinExpiryMinutes, _uploadOptions.MaxExpiryMinutes);
        }

        public async Task<UploadUrlResponse> GenerateUploadUrlAsync(int userId, UploadDocumentDto dto)
        {
            _logger.LogInformation("GenerateUploadUrl: userId={UserId} projectId={ProjectId} file={FileName} size={Size}",
                userId, dto.ProjectId, dto.FileName, dto.FileSizeBytes);

            var user = await _context.Users.FindAsync(userId);
            if (user == null) throw new KeyNotFoundException("User not found");

            var project = await _context.Projects.FindAsync(dto.ProjectId);
            if (project == null) throw new KeyNotFoundException("Project not found");

            // Verify user/project company (Simple check for now)
            if (project.CompanyId != user.CompanyId) throw new UnauthorizedAccessException("Cannot upload to this project");

            // Check Company Quota
            var company = await _context.Companies.FindAsync(user.CompanyId);
            if (company == null) throw new KeyNotFoundException("Company not found");

            if (company.StorageUsedBytes + dto.FileSizeBytes > company.StorageQuotaBytes)
            {
                throw new InvalidOperationException(QuotaExceededMessage);
            }

            string containerName = $"company-{user.CompanyId}";
            string blobName = $"{dto.ProjectId}/{Guid.NewGuid()}_{dto.FileName}";

            // Ensure the container exists before handing the SAS URL to the client
            await _blobStorageService.EnsureContainerExistsAsync(containerName);

            // Generate Write SAS URL — expiry scales with declared file size
            int sasExpiryMinutes = ComputeSasExpiryMinutes(dto.FileSizeBytes);
            // Create without Write: the link can't replace the file after we have checked and counted it.
            string uploadUrl = _blobStorageService.GetSasUri(blobName, containerName, StorageAccessPermissions.Create, sasExpiryMinutes);
            _logger.LogInformation("GenerateUploadUrl: container={Container} blob={Blob} sasExpiry={Expiry}min",
                containerName, blobName, sasExpiryMinutes);

            // Create Pending Document Entity
            var document = new Document
            {
                ProjectId = dto.ProjectId,
                UploadedByUserId = userId,
                FileName = dto.FileName,
                FileExtension = Path.GetExtension(dto.FileName).ToLowerInvariant(),
                FileSizeBytes = dto.FileSizeBytes, // Expected size
                DocumentType = dto.DocumentType,
                Description = dto.Description,
                Tags = dto.Tags != null && dto.Tags.Count > 0
                    ? System.Text.Json.JsonSerializer.Serialize(
                        dto.Tags
                            .Take(10)
                            .Select(t => System.Text.RegularExpressions.Regex.Replace(t.Trim(), @"[<>""'&]", ""))
                            .Where(t => t.Length > 0)
                            .Select(t => t.Length > 50 ? t[..50] : t)
                            .Distinct(StringComparer.OrdinalIgnoreCase)
                            .ToList())
                    : null,
                BlobContainerName = containerName,
                BlobStoragePath = blobName,
                Status = DocumentStatus.Pending,
                Version = 1,
                IsLatestVersion = true,
                CreatedAt = DateTime.UtcNow,
                CreatedBy = user.Email
            };

            _context.Documents.Add(document);
            await _context.SaveChangesAsync();

            return new UploadUrlResponse
            {
                DocumentId = document.Id,
                UploadUrl = uploadUrl,
                BlobName = blobName,
                ExpiresAt = DateTime.UtcNow.AddMinutes(sasExpiryMinutes)
            };
        }

        public async Task<DocumentDto> ConfirmUploadAsync(int documentId, int userId)
        {
            _logger.LogInformation("ConfirmUpload: documentId={DocumentId} userId={UserId}", documentId, userId);

            var document = await _context.Documents
                .Include(d => d.UploadedBy)
                .FirstOrDefaultAsync(d => d.Id == documentId);

            if (document == null) throw new KeyNotFoundException("Document not found");
            if (document.UploadedByUserId != userId) throw new UnauthorizedAccessException();

            // Already counted: checking the file again could only put the storage total out of step.
            if (document.Status == DocumentStatus.Active)
                return MapToDto(document, document.UploadedBy.FirstName + " " + document.UploadedBy.LastName);
            if (document.Status != DocumentStatus.Pending) throw new InvalidOperationException(UploadFailedMessage);

            // Verification Layer 3: Check actual blob size in Azure
            _logger.LogInformation("ConfirmUpload: checking blob container={Container} path={Path}",
                document.BlobContainerName, document.BlobStoragePath);
            long actualSize = await _blobStorageService.GetBlobSizeAsync(document.BlobStoragePath, document.BlobContainerName);
            _logger.LogInformation("ConfirmUpload: blob actualSize={ActualSize} declaredSize={DeclaredSize}",
                actualSize, document.FileSizeBytes);

            if (actualSize == 0) throw new InvalidOperationException("File not found in storage. Upload may have failed.");
            
            // Check if user cheated on size
            if (actualSize > document.FileSizeBytes)
            {
                await RejectUploadAsync(document);
                throw new InvalidOperationException("Uploaded file exceeds the requested size limit. File deleted.");
            }

            // Set Blob Index Tag for Lifecycle Management
            try
            {
                await _blobStorageService.SetBlobTagsAsync(document.BlobStoragePath, document.BlobContainerName, new Dictionary<string, string>
                {
                    { "Status", "Confirmed" }
                });
            }
            catch
            {
                // The file is gone if the document was deleted meanwhile.
                if (!await _context.Documents.AnyAsync(d => d.Id == documentId)) throw new KeyNotFoundException("Document not found");
                throw;
            }
            
            var overQuota = false;
            var strategy = _context.Database.CreateExecutionStrategy();
            try
            {
                await strategy.ExecuteInTransactionAsync(async () =>
                {
                    // Only the request that activates the document counts it, so a repeated confirm can't add it twice.
                    // The actual size may be slightly smaller than declared; we accept it.
                    var activated = await _context.Documents
                        .Where(d => d.Id == documentId && d.Status == DocumentStatus.Pending)
                        .ExecuteUpdateAsync(s => s
                            .SetProperty(d => d.Status, DocumentStatus.Active)
                            .SetProperty(d => d.FileSizeBytes, actualSize)
                            .SetProperty(d => d.UpdatedAt, DateTime.UtcNow));
                    if (activated == 1 && !await TryChangeStorageUsedAsync(document.UploadedBy.CompanyId, actualSize))
                    {
                        overQuota = true;
                        throw new InvalidOperationException(QuotaExceededMessage); // undoes the activation
                    }
                }, () => _context.Documents.AnyAsync(d => d.Id == documentId && d.Status == DocumentStatus.Active));
            }
            catch (InvalidOperationException) when (overQuota)
            {
                await RejectUploadAsync(document);
                throw;
            }

            // Another request may have deleted or failed the document meanwhile.
            await _context.Entry(document).ReloadAsync();
            if (_context.Entry(document).State == EntityState.Detached || document.IsDeleted) throw new KeyNotFoundException("Document not found");
            if (document.Status != DocumentStatus.Active) throw new InvalidOperationException(UploadFailedMessage);

            return MapToDto(document, document.UploadedBy.FirstName + " " + document.UploadedBy.LastName);
        }

        public async Task<string> GenerateDownloadUrlAsync(int documentId, int userId, bool saveAsFile = false)
        {
            var user = await _context.Users.FindAsync(userId);
            if (user == null) throw new KeyNotFoundException("User not found");

            var document = await _context.Documents
                .Include(d => d.Project)
                .FirstOrDefaultAsync(d => d.Id == documentId);
            if (document == null) throw new KeyNotFoundException("Document not found");

            if (document.Project.CompanyId != user.CompanyId)
                throw new UnauthorizedAccessException("Access to this document is not allowed");

            return _blobStorageService.GetSasUri(document.BlobStoragePath, document.BlobContainerName, StorageAccessPermissions.Read, 10,
                saveAsFile ? document.FileName : null);
        }

        public async Task<DocumentDto> GetDocumentAsync(int documentId, int userId)
        {
            var user = await _context.Users.FindAsync(userId);
            if (user == null) throw new KeyNotFoundException("User not found");

            var document = await _context.Documents
                .Include(d => d.UploadedBy)
                .Include(d => d.Project)
                .FirstOrDefaultAsync(d => d.Id == documentId);

            if (document == null) throw new KeyNotFoundException("Document not found");

            if (document.Project.CompanyId != user.CompanyId)
                throw new UnauthorizedAccessException("Access to this document is not allowed");

            return MapToDto(document, document.UploadedBy.FirstName + " " + document.UploadedBy.LastName);
        }

        public async Task<IEnumerable<DocumentDto>> GetProjectDocumentsAsync(int projectId, int userId)
        {
            var user = await _context.Users.FindAsync(userId);
            if (user == null) throw new KeyNotFoundException("User not found");

            return await _context.Documents
                .Where(d => d.ProjectId == projectId && d.Project.CompanyId == user.CompanyId && d.Status == DocumentStatus.Active)
                .Include(d => d.UploadedBy)
                .Select(d => MapToDto(d, d.UploadedBy.FirstName + " " + d.UploadedBy.LastName))
                .ToListAsync();
        }

        public async Task DeleteDocumentAsync(int documentId, int userId)
        {
            var user = await _context.Users.FindAsync(userId);
            if (user == null) throw new KeyNotFoundException("User not found");

            var document = await _context.Documents
                .Include(d => d.UploadedBy)
                .Include(d => d.Project)
                .FirstOrDefaultAsync(d => d.Id == documentId);

            if (document == null) throw new KeyNotFoundException("Document not found");

            if (document.Project.CompanyId != user.CompanyId)
                throw new UnauthorizedAccessException("Access to this document is not allowed");

            // Only the uploader or admins/owners can delete
            var isAdminOrOwner = user.Role == Domain.Enums.UserRole.CompanyOwner || user.Role == Domain.Enums.UserRole.Admin;
            if (document.UploadedByUserId != userId && !isAdminOrOwner)
                throw new UnauthorizedAccessException("Only the uploader, an admin, or a company owner can delete this document");

            // Mark it deleted first: the row stays, hidden, as the record of a file that still has to be removed.
            var row = _context.Documents.Where(d => d.Id == documentId);
            var strategy = _context.Database.CreateExecutionStrategy();
            await strategy.ExecuteInTransactionAsync(async () =>
            {
                // The update also locks the row, so a confirm can't change its status or size meanwhile.
                var marked = await row.ExecuteUpdateAsync(s => s
                    .SetProperty(d => d.IsDeleted, true)
                    .SetProperty(d => d.UpdatedAt, DateTime.UtcNow));
                if (marked == 0) throw new KeyNotFoundException("Document not found");
                if (await _context.Documents.AnyAsync(d => d.ParentDocumentId == documentId))
                    throw new InvalidOperationException("Cannot delete a document that has newer versions");
                var current = await row.IgnoreQueryFilters().Select(d => new { d.Status, d.FileSizeBytes }).SingleAsync();

                // Only confirmed uploads were added to the total.
                if (current.Status == DocumentStatus.Active)
                    await TryChangeStorageUsedAsync(document.UploadedBy.CompanyId, -current.FileSizeBytes);
            }, async () => !await row.AnyAsync());

            try
            {
                await _blobStorageService.DeleteAsync(document.BlobStoragePath, document.BlobContainerName);
                await row.IgnoreQueryFilters().ExecuteDeleteAsync();
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Document {DocumentId} is deleted but its file or row is not removed yet; the cleanup service will retry", documentId);
            }
        }

        // The database does the check and the maths, so parallel requests can't pass the quota or overwrite each other's change.
        // False: the added bytes don't fit in the quota.
        private async Task<bool> TryChangeStorageUsedAsync(int companyId, long bytes) =>
            await _context.Companies
                .Where(c => c.Id == companyId && (bytes <= 0 || c.StorageUsedBytes + bytes <= c.StorageQuotaBytes))
                .ExecuteUpdateAsync(s => s.SetProperty(c => c.StorageUsedBytes, c => Math.Max(0, c.StorageUsedBytes + bytes))) == 1;

        /// <summary>Fails the upload and removes its file, unless a parallel confirm has already accepted and counted it.</summary>
        private async Task RejectUploadAsync(Document document)
        {
            var failed = await _context.Documents
                .Where(d => d.Id == document.Id && d.Status != DocumentStatus.Active)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(d => d.Status, DocumentStatus.Failed)
                    .SetProperty(d => d.UpdatedAt, DateTime.UtcNow));
            if (failed == 1)
                await _blobStorageService.DeleteAsync(document.BlobStoragePath, document.BlobContainerName);
        }

        private static DocumentDto MapToDto(Document doc, string uploaderName)
        {
            List<string> tags = new();
            if (!string.IsNullOrEmpty(doc.Tags))
            {
                try { tags = System.Text.Json.JsonSerializer.Deserialize<List<string>>(doc.Tags) ?? new(); }
                catch
                {
                    // Backward-compat: legacy comma-separated format
                    tags = doc.Tags
                        .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                        .ToList();
                }
            }

            return new DocumentDto
            {
                Id = doc.Id,
                ProjectId = doc.ProjectId,
                FileName = doc.FileName,
                FileExtension = doc.FileExtension,
                FileSizeBytes = doc.FileSizeBytes,
                Description = doc.Description,
                DocumentType = doc.DocumentType.ToString(),
                Version = doc.Version,
                IsLatestVersion = doc.IsLatestVersion,
                UploadedBy = uploaderName,
                CreatedAt = doc.CreatedAt,
                Tags = tags,
            };
        }
    }
}
