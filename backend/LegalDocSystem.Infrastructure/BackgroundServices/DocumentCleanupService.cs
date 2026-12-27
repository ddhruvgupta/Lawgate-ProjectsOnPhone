using LegalDocSystem.Application.Interfaces;
using LegalDocSystem.Domain.Enums;
using LegalDocSystem.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace LegalDocSystem.Infrastructure.BackgroundServices;

public class DocumentCleanupService : BackgroundService
{
    private readonly IServiceProvider _serviceProvider;
    private readonly ILogger<DocumentCleanupService> _logger;
    private readonly TimeSpan _checkInterval = TimeSpan.FromHours(6);
    private readonly TimeSpan _expirationThreshold = TimeSpan.FromHours(6);

    public DocumentCleanupService(
        IServiceProvider serviceProvider,
        ILogger<DocumentCleanupService> logger)
    {
        _serviceProvider = serviceProvider;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation("Document Cleanup Service is starting.");

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await CleanupDocumentsAsync(stoppingToken);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error occurred while cleaning up documents.");
            }

            try
            {
                await DeleteExpiredRefreshTokensAsync(stoppingToken);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error occurred while deleting expired refresh tokens.");
            }

            await Task.Delay(_checkInterval, stoppingToken);
        }

        _logger.LogInformation("Document Cleanup Service is stopping.");
    }

    private async Task DeleteExpiredRefreshTokensAsync(CancellationToken stoppingToken)
    {
        using var scope = _serviceProvider.CreateScope();
        var context = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        await context.RefreshTokens.Where(t => t.ExpiresAt < DateTime.UtcNow).ExecuteDeleteAsync(stoppingToken);
        await context.UserSessions.Where(s => !s.RefreshTokens.Any()).ExecuteDeleteAsync(stoppingToken);
    }

    /// <summary>Removes unfinished uploads and deleted documents, together with their files.</summary>
    public async Task CleanupDocumentsAsync(CancellationToken stoppingToken)
    {
        using var scope = _serviceProvider.CreateScope();
        var context = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var blobStorage = scope.ServiceProvider.GetRequiredService<IBlobStorageService>();

        var expirationDate = DateTime.UtcNow.Subtract(_expirationThreshold);

        // Mark first, so a late confirm can't activate a document whose file is being removed.
        await context.Documents
            .Where(d => (d.Status == DocumentStatus.Pending || d.Status == DocumentStatus.Failed) && d.CreatedAt < expirationDate)
            .ExecuteUpdateAsync(s => s.SetProperty(d => d.IsDeleted, true), stoppingToken);

        var deleted = context.Documents.IgnoreQueryFilters().Where(d => d.IsDeleted);
        foreach (var document in await deleted.AsNoTracking().ToListAsync(stoppingToken))
        {
            try
            {
                await blobStorage.DeleteAsync(document.BlobStoragePath, document.BlobContainerName);
                await deleted.Where(d => d.Id == document.Id).ExecuteDeleteAsync(stoppingToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogError(ex, "Could not remove deleted document {DocumentId}; will retry", document.Id);
            }
        }
    }
}
