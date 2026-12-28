using System.Collections.Concurrent;
using System.Data.Common;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using LegalDocSystem.Application.Interfaces;
using LegalDocSystem.Domain.Entities;
using LegalDocSystem.Domain.Enums;
using LegalDocSystem.Infrastructure.BackgroundServices;
using LegalDocSystem.Infrastructure.Data;
using LegalDocSystem.Infrastructure.Services;
using LegalDocSystem.IntegrationTests.Infrastructure;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace LegalDocSystem.IntegrationTests.Controllers;

/// <summary>
/// Fake blob storage used in integration tests — avoids needing a real Azure connection.
/// Returns predictable SAS-like URLs and simulates a single stored blob.
/// </summary>
internal sealed class FakeBlobStorageService : IBlobStorageService
{
    private readonly ConcurrentDictionary<string, long> _blobs = new();

    public ConcurrentBag<string> ConfirmedBlobs { get; } = new();

    public bool FailDeletes { get; set; }

    /// <summary>Runs in the middle of a confirm, to force a race.</summary>
    public Func<Task>? DuringConfirm { get; set; }

    public bool HasBlob(string path) => _blobs.ContainsKey(path);

    /// <summary>Pre-seed a blob so ConfirmUpload succeeds in tests.</summary>
    public void SeedBlob(string path, long size) => _blobs[path] = size;

    public Task<string> UploadAsync(Stream content, string fileName, string containerName)
    {
        _blobs[fileName] = content.Length;
        return Task.FromResult($"https://fake.blob/{containerName}/{fileName}");
    }

    public Task<Stream> DownloadAsync(string fileName, string containerName)
    {
        var size = _blobs.GetValueOrDefault(fileName, 0L);
        return Task.FromResult<Stream>(new MemoryStream(new byte[checked((int)size)]));
    }

    public Task DeleteAsync(string fileName, string containerName)
    {
        if (FailDeletes) throw new IOException("Storage is down");
        _blobs.TryRemove(fileName, out _);
        return Task.CompletedTask;
    }

    public string GetSasUri(string fileName, string containerName, StorageAccessPermissions permissions, int expirationMinutes = 60, string? downloadFileName = null)
        => $"https://fake.blob/{containerName}/{fileName}?sas=fake&exp={expirationMinutes}&save={downloadFileName}";

    public Task<long> GetBlobSizeAsync(string fileName, string containerName)
    {
        var size = _blobs.GetValueOrDefault(fileName, 0L);
        return Task.FromResult(size);
    }

    public Task EnsureContainerExistsAsync(string containerName)
        => Task.CompletedTask;

    public async Task SetBlobTagsAsync(string fileName, string containerName, IDictionary<string, string> tags)
    {
        if (DuringConfirm != null) await DuringConfirm();
        if (!HasBlob(fileName)) throw new FileNotFoundException("Blob not found"); // as Azure does
        if (tags.TryGetValue("Status", out var status) && status == "Confirmed") ConfirmedBlobs.Add(fileName);
    }
}

/// <summary>Reports the first commit as a lost connection, after the database has saved it.</summary>
internal sealed class LostCommitReply : DbTransactionInterceptor
{
    private bool _done;

    public override Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData eventData, CancellationToken cancellationToken = default)
    {
        if (_done) return Task.CompletedTask;
        _done = true;
        throw new TimeoutException("Connection lost while committing");
    }
}

[Collection("Integration")]
public class DocumentControllerTests : IAsyncLifetime
{
    private readonly TestWebAppFactory _factory;
    private WebApplicationFactory<Program> _app = null!;
    private HttpClient _client = null!;
    private FakeBlobStorageService _fakeBlob = null!;

    public DocumentControllerTests(TestWebAppFactory factory)
    {
        _factory = factory;
    }

    public async Task InitializeAsync()
    {
        await _factory.InitializeDatabaseAsync();

        // Replace IBlobStorageService with a fake for this test run
        _fakeBlob = new FakeBlobStorageService();
        _factory.Services.GetRequiredService<IServiceScopeFactory>(); // warm-up

        _app = _factory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureServices(services =>
            {
                var existing = services.SingleOrDefault(d => d.ServiceType == typeof(IBlobStorageService));
                if (existing != null) services.Remove(existing);
                services.AddScoped<IBlobStorageService>(_ => _fakeBlob);
            });
        });
        _client = _app.CreateClient();

        var token = await _factory.GetAuthTokenAsync(_client, "owner@test.com", "Test@1234");
        _client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
    }

    public Task DisposeAsync()
    {
        _client.Dispose();
        return Task.CompletedTask;
    }

    // ── Helpers ──────────────────────────────────────────────────────────

    private async Task<int> GetProjectIdAsync()
    {
        var response = await _client.GetAsync("/api/projects");
        response.EnsureSuccessStatusCode();
        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var projects = doc.RootElement.EnumerateArray().ToList();

        if (projects.Count > 0)
            return projects[0].GetProperty("id").GetInt32();

        // Create one if none exist
        var create = await _client.PostAsJsonAsync("/api/projects", new
        {
            name = "Doc Test Project",
            description = "for doc upload tests",
            status = "Intake"
        });
        create.StatusCode.Should().Be(HttpStatusCode.Created);
        var created = await create.Content.ReadAsStringAsync();
        using var d2 = JsonDocument.Parse(created);
        return d2.RootElement.GetProperty("id").GetInt32();
    }

    private static object UploadUrlPayload(int projectId, string fileName = "brief.pdf", long size = 2048) => new
    {
        projectId,
        fileName,
        fileSizeBytes = size,
        documentType = 2, // Brief
        description = "Integration test doc",
        contentType = "application/pdf"
    };

    // ── POST /api/documents/upload-url ────────────────────────────────────

    [Fact]
    public async Task GenerateUploadUrl_WithoutAuth_Returns401()
    {
        var anon = _factory.CreateClient();
        var projectId = await GetProjectIdAsync();
        var response = await anon.PostAsJsonAsync("/api/documents/upload-url", UploadUrlPayload(projectId));
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task GenerateUploadUrl_ValidRequest_Returns200WithSasUrl()
    {
        var projectId = await GetProjectIdAsync();

        var response = await _client.PostAsJsonAsync("/api/documents/upload-url", UploadUrlPayload(projectId));

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(body);
        doc.RootElement.GetProperty("uploadUrl").GetString().Should().StartWith("https://fake.blob/");
        doc.RootElement.GetProperty("documentId").GetInt32().Should().BeGreaterThan(0);
        doc.RootElement.GetProperty("blobName").GetString().Should().NotBeNullOrEmpty();
    }

    [Fact]
    public async Task GenerateUploadUrl_NonExistentProject_Returns404()
    {
        var response = await _client.PostAsJsonAsync("/api/documents/upload-url", UploadUrlPayload(99999));
        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task GenerateUploadUrl_MissingRequiredFields_Returns400()
    {
        // Missing fileName and fileSizeBytes
        var response = await _client.PostAsJsonAsync("/api/documents/upload-url", new
        {
            projectId = 1,
            documentType = 2
        });
        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    // ── POST /api/documents/{id}/confirm ─────────────────────────────────

    [Fact]
    public async Task ConfirmUpload_WithoutAuth_Returns401()
    {
        var anon = _factory.CreateClient();
        var response = await anon.PostAsync("/api/documents/1/confirm", null);
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task ConfirmUpload_WhenBlobSeeded_Returns200WithActiveDocument()
    {
        var projectId = await GetProjectIdAsync();

        // Step 1: get upload URL (creates pending document)
        var uploadResp = await _client.PostAsJsonAsync("/api/documents/upload-url", UploadUrlPayload(projectId, size: 1024));
        uploadResp.StatusCode.Should().Be(HttpStatusCode.OK);
        var uploadBody = await uploadResp.Content.ReadAsStringAsync();
        using var uploadDoc = JsonDocument.Parse(uploadBody);
        var documentId = uploadDoc.RootElement.GetProperty("documentId").GetInt32();
        var blobName = uploadDoc.RootElement.GetProperty("blobName").GetString()!;

        // Simulate a successful blob PUT: seed the fake blob with the right path and size
        _fakeBlob.SeedBlob(blobName, 1024);

        // Step 2: confirm
        var confirmResp = await _client.PostAsync($"/api/documents/{documentId}/confirm", null);
        confirmResp.StatusCode.Should().Be(HttpStatusCode.OK);

        var body = await confirmResp.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(body);
        doc.RootElement.GetProperty("id").GetInt32().Should().Be(documentId);
        doc.RootElement.GetProperty("fileName").GetString().Should().Be("brief.pdf");
    }

    [Fact]
    public async Task ConfirmUpload_WhenBlobNotUploaded_Returns400()
    {
        var projectId = await GetProjectIdAsync();

        var uploadResp = await _client.PostAsJsonAsync("/api/documents/upload-url", UploadUrlPayload(projectId));
        uploadResp.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await uploadResp.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(body);
        var documentId = doc.RootElement.GetProperty("documentId").GetInt32();

        // Do NOT seed the blob → size returns 0
        var confirmResp = await _client.PostAsync($"/api/documents/{documentId}/confirm", null);
        confirmResp.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task ConfirmUpload_NonExistentDocument_Returns404()
    {
        var response = await _client.PostAsync("/api/documents/99999/confirm", null);
        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    // ── GET /api/documents/{id}/download-url ─────────────────────────────

    [Fact]
    public async Task GetDownloadUrl_WithoutAuth_Returns401()
    {
        var anon = _factory.CreateClient();
        var response = await anon.GetAsync("/api/documents/1/download-url");
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task GetDownloadUrl_ForOwnedDocument_Returns200WithUrl()
    {
        // Create + confirm a document first
        var projectId = await GetProjectIdAsync();
        var uploadResp = await _client.PostAsJsonAsync("/api/documents/upload-url", UploadUrlPayload(projectId, size: 512));
        var uploadBody = await uploadResp.Content.ReadAsStringAsync();
        using var uploadDoc = JsonDocument.Parse(uploadBody);
        var documentId = uploadDoc.RootElement.GetProperty("documentId").GetInt32();
        var blobName = uploadDoc.RootElement.GetProperty("blobName").GetString()!;
        _fakeBlob.SeedBlob(blobName, 512);
        await _client.PostAsync($"/api/documents/{documentId}/confirm", null);

        var response = await _client.GetAsync($"/api/documents/{documentId}/download-url");

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(body);
        doc.RootElement.GetProperty("downloadUrl").GetString().Should().StartWith("https://fake.blob/").And.EndWith("&save=");

        var saveResponse = await _client.GetAsync($"/api/documents/{documentId}/download-url?download=true");
        using var saveDoc = JsonDocument.Parse(await saveResponse.Content.ReadAsStringAsync());
        saveDoc.RootElement.GetProperty("downloadUrl").GetString().Should().MatchRegex("&save=.+");
    }

    [Fact]
    public async Task GetDownloadUrl_NonExistentDocument_Returns404()
    {
        var response = await _client.GetAsync("/api/documents/99999/download-url");
        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    // ── GET /api/documents/project/{projectId} ───────────────────────────

    [Fact]
    public async Task GetProjectDocuments_WithoutAuth_Returns401()
    {
        var anon = _factory.CreateClient();
        var response = await anon.GetAsync("/api/documents/project/1");
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task GetProjectDocuments_EmptyProject_Returns200WithEmptyArray()
    {
        var projectId = await GetProjectIdAsync();
        var response = await _client.GetAsync($"/api/documents/project/{projectId}");

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(body);
        doc.RootElement.ValueKind.Should().Be(JsonValueKind.Array);
    }

    [Fact]
    public async Task GetProjectDocuments_AfterConfirmedUpload_ReturnsDocument()
    {
        var projectId = await GetProjectIdAsync();

        var uploadResp = await _client.PostAsJsonAsync("/api/documents/upload-url", UploadUrlPayload(projectId, "motion.docx", 2048));
        var uploadBody = await uploadResp.Content.ReadAsStringAsync();
        using var uploadDoc = JsonDocument.Parse(uploadBody);
        var documentId = uploadDoc.RootElement.GetProperty("documentId").GetInt32();
        var blobName = uploadDoc.RootElement.GetProperty("blobName").GetString()!;
        _fakeBlob.SeedBlob(blobName, 2048);
        await _client.PostAsync($"/api/documents/{documentId}/confirm", null);

        var response = await _client.GetAsync($"/api/documents/project/{projectId}");
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadAsStringAsync();
        using var listDoc = JsonDocument.Parse(body);
        var docs = listDoc.RootElement.EnumerateArray().ToList();
        docs.Should().Contain(d => d.GetProperty("id").GetInt32() == documentId);
    }

    /// <summary>Uploads a document as the test firm, then signs in as the owner of another firm.</summary>
    private async Task<(int ProjectId, int DocumentId)> UploadThenSwitchToAnotherFirmAsync()
    {
        var projectId = await GetProjectIdAsync();
        var uploadResp = await _client.PostAsJsonAsync("/api/documents/upload-url", UploadUrlPayload(projectId, size: 256));
        using var uploadDoc = JsonDocument.Parse(await uploadResp.Content.ReadAsStringAsync());
        var documentId = uploadDoc.RootElement.GetProperty("documentId").GetInt32();
        _fakeBlob.SeedBlob(uploadDoc.RootElement.GetProperty("blobName").GetString()!, 256);
        (await _client.PostAsync($"/api/documents/{documentId}/confirm", null)).EnsureSuccessStatusCode();

        var email = $"owner-{Guid.NewGuid():N}@otherfirm.com";
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.Users.Add(new User
            {
                Company = new Company
                {
                    Name = "Other Law Firm", Email = email, SubscriptionTier = SubscriptionTier.Trial,
                    SubscriptionStartDate = DateTime.UtcNow, IsActive = true, CreatedBy = "TestSetup"
                },
                FirstName = "Other", LastName = "Owner", Email = email,
                PasswordHash = BCrypt.Net.BCrypt.HashPassword("Test@1234"),
                Role = UserRole.CompanyOwner, IsActive = true, IsEmailVerified = true, CreatedBy = "TestSetup"
            });
            await db.SaveChangesAsync();
        }
        var token = await _factory.GetAuthTokenAsync(_client, email, "Test@1234");
        _client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return (projectId, documentId);
    }

    [Fact]
    public async Task GetDocument_FromAnotherCompany_Returns403()
    {
        var (_, documentId) = await UploadThenSwitchToAnotherFirmAsync();

        var response = await _client.GetAsync($"/api/documents/{documentId}");

        response.StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task GetProjectDocuments_FromAnotherCompany_ReturnsEmptyList()
    {
        var (projectId, _) = await UploadThenSwitchToAnotherFirmAsync();

        var response = await _client.GetAsync($"/api/documents/project/{projectId}");

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        (await response.Content.ReadAsStringAsync()).Should().Be("[]");
    }

    // ── DELETE /api/documents/{id} ────────────────────────────────────────

    [Fact]
    public async Task DeleteDocument_WithoutAuth_Returns401()
    {
        var anon = _factory.CreateClient();
        var response = await anon.DeleteAsync("/api/documents/1");
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task DeleteDocument_AsOwner_Returns204()
    {
        var projectId = await GetProjectIdAsync();
        var uploadResp = await _client.PostAsJsonAsync("/api/documents/upload-url", UploadUrlPayload(projectId, size: 256));
        var uploadBody = await uploadResp.Content.ReadAsStringAsync();
        using var uploadDoc = JsonDocument.Parse(uploadBody);
        var documentId = uploadDoc.RootElement.GetProperty("documentId").GetInt32();
        var blobName = uploadDoc.RootElement.GetProperty("blobName").GetString()!;
        _fakeBlob.SeedBlob(blobName, 256);
        await _client.PostAsync($"/api/documents/{documentId}/confirm", null);

        var deleteResp = await _client.DeleteAsync($"/api/documents/{documentId}");
        deleteResp.StatusCode.Should().Be(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task DeleteDocument_AsRegularUser_Returns403()
    {
        // Get a token for the regular User role member
        var memberClient = _factory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureServices(services =>
            {
                var existing = services.SingleOrDefault(d => d.ServiceType == typeof(IBlobStorageService));
                if (existing != null) services.Remove(existing);
                services.AddScoped<IBlobStorageService>(_ => _fakeBlob);
            });
        }).CreateClient();
        var memberToken = await _factory.GetAuthTokenAsync(memberClient, "member@test.com", "Test@1234");
        memberClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", memberToken);

        var projectId = await GetProjectIdAsync();
        var uploadResp = await _client.PostAsJsonAsync("/api/documents/upload-url", UploadUrlPayload(projectId, size: 256));
        var uploadBody = await uploadResp.Content.ReadAsStringAsync();
        using var uploadDoc = JsonDocument.Parse(uploadBody);
        var documentId = uploadDoc.RootElement.GetProperty("documentId").GetInt32();
        var blobName = uploadDoc.RootElement.GetProperty("blobName").GetString()!;
        _fakeBlob.SeedBlob(blobName, 256);
        await _client.PostAsync($"/api/documents/{documentId}/confirm", null);

        var deleteResp = await memberClient.DeleteAsync($"/api/documents/{documentId}");
        deleteResp.StatusCode.Should().Be(HttpStatusCode.Forbidden);

        memberClient.Dispose();
    }

    [Fact]
    public async Task DeleteDocument_NonExistentDocument_Returns404()
    {
        var response = await _client.DeleteAsync("/api/documents/99999");
        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    // ── Storage total and file safety ─────────────────────────────────────

    private async Task<T> WithDbAsync<T>(Func<ApplicationDbContext, Task<T>> work)
    {
        using var scope = _factory.Services.CreateScope();
        return await work(scope.ServiceProvider.GetRequiredService<ApplicationDbContext>());
    }

    private Task<long> StorageUsedAsync()
        => WithDbAsync(db => db.Users.Where(u => u.Email == "owner@test.com").Select(u => u.Company.StorageUsedBytes).SingleAsync());

    private Task<bool> RowExistsAsync(int id)
        => WithDbAsync(db => db.Documents.IgnoreQueryFilters().AnyAsync(d => d.Id == id));

    private Task RunCleanupAsync()
        => new DocumentCleanupService(_app.Services, NullLogger<DocumentCleanupService>.Instance).CleanupDocumentsAsync(default);

    private Task SetStorageUsedAsync(long bytes)
        => WithDbAsync(db => db.Companies.Where(c => c.Users.Any(u => u.Email == "owner@test.com"))
            .ExecuteUpdateAsync(s => s.SetProperty(c => c.StorageUsedBytes, bytes)));

    private async Task<(int Id, string Blob)> UploadAsync(int projectId, long size, bool confirm = true)
    {
        var response = await _client.PostAsJsonAsync("/api/documents/upload-url", UploadUrlPayload(projectId, size: size));
        response.EnsureSuccessStatusCode();
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var id = json.RootElement.GetProperty("documentId").GetInt32();
        var blob = json.RootElement.GetProperty("blobName").GetString()!;
        _fakeBlob.SeedBlob(blob, size);
        if (confirm) (await _client.PostAsync($"/api/documents/{id}/confirm", null)).EnsureSuccessStatusCode();
        return (id, blob);
    }

    [Fact]
    public async Task ParallelUploadsAndDeletes_KeepTheStorageTotalExact()
    {
        var projectId = await GetProjectIdAsync();
        var before = await StorageUsedAsync();
        var docs = new List<(int Id, string Blob)>();
        for (var i = 0; i < 8; i++) docs.Add(await UploadAsync(projectId, 1000, confirm: false));

        var confirms = await Task.WhenAll(docs.Select(d => _client.PostAsync($"/api/documents/{d.Id}/confirm", null)));
        confirms.Should().OnlyContain(r => r.StatusCode == HttpStatusCode.OK);
        (await StorageUsedAsync()).Should().Be(before + 8_000);

        var deletes = await Task.WhenAll(docs.Select(d => _client.DeleteAsync($"/api/documents/{d.Id}")));
        deletes.Should().OnlyContain(r => r.StatusCode == HttpStatusCode.NoContent);
        (await StorageUsedAsync()).Should().Be(before);
    }

    [Fact]
    public async Task ParallelUploads_CannotExceedTheQuota()
    {
        var projectId = await GetProjectIdAsync();
        var before = await StorageUsedAsync();
        var quota = await WithDbAsync(db => db.Users.Where(u => u.Email == "owner@test.com").Select(u => u.Company.StorageQuotaBytes).SingleAsync());
        await SetStorageUsedAsync(quota - 3_000); // room for exactly three
        try
        {
            var docs = new List<(int Id, string Blob)>();
            for (var i = 0; i < 6; i++) docs.Add(await UploadAsync(projectId, 1000, confirm: false));

            var confirms = await Task.WhenAll(docs.Select(d => _client.PostAsync($"/api/documents/{d.Id}/confirm", null)));

            (await StorageUsedAsync()).Should().Be(quota);
            confirms.Count(r => r.StatusCode == HttpStatusCode.OK).Should().Be(3);
            for (var i = 0; i < docs.Count; i++)
            {
                var accepted = confirms[i].StatusCode == HttpStatusCode.OK;
                var id = docs[i].Id;
                _fakeBlob.HasBlob(docs[i].Blob).Should().Be(accepted);
                (await WithDbAsync(db => db.Documents.SingleAsync(d => d.Id == id))).Status
                    .Should().Be(accepted ? DocumentStatus.Active : DocumentStatus.Failed);
                if (accepted) continue;
                confirms[i].StatusCode.Should().Be(HttpStatusCode.BadRequest);
                (await confirms[i].Content.ReadAsStringAsync()).Should().Contain("Company storage quota exceeded");
            }
        }
        finally
        {
            await SetStorageUsedAsync(before);
        }
    }

    [Fact]
    public async Task ConfirmUpload_SentTwice_CountsTheFileOnce()
    {
        var projectId = await GetProjectIdAsync();
        var before = await StorageUsedAsync();
        var (id, blob) = await UploadAsync(projectId, 1000, confirm: false);
        _fakeBlob.SeedBlob(blob, 900); // smaller than declared: the real size counts

        var responses = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => _client.PostAsync($"/api/documents/{id}/confirm", null)));

        responses.Should().OnlyContain(r => r.StatusCode == HttpStatusCode.OK);
        (await StorageUsedAsync()).Should().Be(before + 900);
        var doc = await WithDbAsync(db => db.Documents.SingleAsync(d => d.Id == id));
        doc.Status.Should().Be(DocumentStatus.Active);
        doc.FileSizeBytes.Should().Be(900);
        _fakeBlob.ConfirmedBlobs.Should().Contain(blob);
    }

    [Fact]
    public async Task DeleteDocument_SentTwice_SubtractsTheFileOnce()
    {
        var projectId = await GetProjectIdAsync();
        await UploadAsync(projectId, 5000); // room for a second subtraction to show
        var before = await StorageUsedAsync();
        var (id, blob) = await UploadAsync(projectId, 1000);

        var responses = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => _client.DeleteAsync($"/api/documents/{id}")));

        responses.Count(r => r.StatusCode == HttpStatusCode.NoContent).Should().Be(1);
        responses.Count(r => r.StatusCode == HttpStatusCode.NotFound).Should().Be(4);
        (await StorageUsedAsync()).Should().Be(before);
        _fakeBlob.HasBlob(blob).Should().BeFalse();
    }

    [Fact]
    public async Task DeleteDocument_NeverConfirmed_LeavesTheStorageTotalAlone()
    {
        var projectId = await GetProjectIdAsync();
        await UploadAsync(projectId, 5000);
        var before = await StorageUsedAsync();
        var (id, _) = await UploadAsync(projectId, 1000, confirm: false);

        (await _client.DeleteAsync($"/api/documents/{id}")).StatusCode.Should().Be(HttpStatusCode.NoContent);

        (await StorageUsedAsync()).Should().Be(before);
    }

    [Fact]
    public async Task DeleteDocument_StorageTotalNeverGoesNegative()
    {
        var projectId = await GetProjectIdAsync();
        var before = await StorageUsedAsync();
        var (id, _) = await UploadAsync(projectId, 1000);
        await SetStorageUsedAsync(10);
        try
        {
            (await _client.DeleteAsync($"/api/documents/{id}")).StatusCode.Should().Be(HttpStatusCode.NoContent);
            (await StorageUsedAsync()).Should().Be(0);
        }
        finally
        {
            await SetStorageUsedAsync(before); // the database is shared with the other tests
        }
    }

    [Fact]
    public async Task DeleteDocument_WithANewerVersion_IsRefusedAndKeepsTheFile()
    {
        var projectId = await GetProjectIdAsync();
        var (id, blob) = await UploadAsync(projectId, 1000);
        var (childId, _) = await UploadAsync(projectId, 1000);
        await WithDbAsync(db => db.Documents.Where(d => d.Id == childId)
            .ExecuteUpdateAsync(s => s.SetProperty(d => d.ParentDocumentId, id)));
        var before = await StorageUsedAsync();

        var response = await _client.DeleteAsync($"/api/documents/{id}");

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        _fakeBlob.HasBlob(blob).Should().BeTrue();
        (await StorageUsedAsync()).Should().Be(before);
    }

    [Fact]
    public async Task DeleteDocument_WhenStorageIsDown_IsFinishedByTheCleanup()
    {
        var projectId = await GetProjectIdAsync();
        var before = await StorageUsedAsync();
        var (id, blob) = await UploadAsync(projectId, 1000);
        _fakeBlob.FailDeletes = true;

        (await _client.DeleteAsync($"/api/documents/{id}")).StatusCode.Should().Be(HttpStatusCode.NoContent);

        (await _client.GetAsync($"/api/documents/{id}")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await _client.GetAsync($"/api/documents/{id}/download-url")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await _client.GetStringAsync($"/api/documents/project/{projectId}")).Should().NotContain($"\"id\":{id},");
        (await StorageUsedAsync()).Should().Be(before);

        await RunCleanupAsync(); // storage is still down: the record must survive for the next try
        (await RowExistsAsync(id)).Should().BeTrue();

        _fakeBlob.FailDeletes = false;
        await RunCleanupAsync();
        _fakeBlob.HasBlob(blob).Should().BeFalse();
        (await RowExistsAsync(id)).Should().BeFalse();
        (await StorageUsedAsync()).Should().Be(before);
    }

    [Fact]
    public async Task ConfirmUpload_LargerThanDeclared_FailsAndRemovesTheFile()
    {
        var projectId = await GetProjectIdAsync();
        var before = await StorageUsedAsync();
        var (id, blob) = await UploadAsync(projectId, 1000, confirm: false);
        _fakeBlob.SeedBlob(blob, 5000);

        var response = await _client.PostAsync($"/api/documents/{id}/confirm", null);

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        _fakeBlob.HasBlob(blob).Should().BeFalse();
        (await WithDbAsync(db => db.Documents.SingleAsync(d => d.Id == id))).Status.Should().Be(DocumentStatus.Failed);
        (await StorageUsedAsync()).Should().Be(before);
    }

    [Fact]
    public async Task ConfirmUpload_AgainAfterTheFileGrew_KeepsTheCountedDocument()
    {
        var projectId = await GetProjectIdAsync();
        var before = await StorageUsedAsync();
        var (id, blob) = await UploadAsync(projectId, 1000);
        _fakeBlob.SeedBlob(blob, 5000); // the upload link still works for a while

        (await _client.PostAsync($"/api/documents/{id}/confirm", null)).StatusCode.Should().Be(HttpStatusCode.OK);

        (await StorageUsedAsync()).Should().Be(before + 1000);
        (await _client.DeleteAsync($"/api/documents/{id}")).StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await StorageUsedAsync()).Should().Be(before);
    }

    [Theory]
    [InlineData(false, HttpStatusCode.NotFound)]
    [InlineData(true, HttpStatusCode.BadRequest)]
    public async Task ConfirmUpload_WhenDeletedOrFailedMeanwhile_IsRefused(bool failed, HttpStatusCode expected)
    {
        var projectId = await GetProjectIdAsync();
        var before = await StorageUsedAsync();
        var (id, _) = await UploadAsync(projectId, 1000, confirm: false);
        _fakeBlob.DuringConfirm = async () =>
        {
            if (failed)
                await WithDbAsync(db => db.Documents.Where(d => d.Id == id)
                    .ExecuteUpdateAsync(s => s.SetProperty(d => d.Status, DocumentStatus.Failed)));
            else
                (await _client.DeleteAsync($"/api/documents/{id}")).EnsureSuccessStatusCode();
        };

        (await _client.PostAsync($"/api/documents/{id}/confirm", null)).StatusCode.Should().Be(expected);

        (await StorageUsedAsync()).Should().Be(before);
    }

    [Fact]
    public async Task DeleteDocument_WhileItIsBeingConfirmed_AlwaysDeletes()
    {
        var projectId = await GetProjectIdAsync();
        var before = await StorageUsedAsync();
        for (var round = 0; round < 5; round++)
        {
            var docs = new List<(int Id, string Blob)>();
            for (var i = 0; i < 4; i++) docs.Add(await UploadAsync(projectId, 1000, confirm: false));

            var confirms = docs.Select(d => _client.PostAsync($"/api/documents/{d.Id}/confirm", null)).ToList();
            var deletes = await Task.WhenAll(docs.Select(d => _client.DeleteAsync($"/api/documents/{d.Id}")));
            await Task.WhenAll(confirms);

            deletes.Should().OnlyContain(r => r.StatusCode == HttpStatusCode.NoContent);
        }
        (await StorageUsedAsync()).Should().Be(before);
    }

    [Fact]
    public async Task DeleteDocument_WhenTheCommitReplyIsLost_StillRemovesTheFileOnce()
    {
        var projectId = await GetProjectIdAsync();
        await UploadAsync(projectId, 5000); // room for a second subtraction to show
        var before = await StorageUsedAsync();
        var (id, blob) = await UploadAsync(projectId, 1000);
        var (connection, ownerId) = await WithDbAsync(async db =>
            (db.Database.GetConnectionString(), (await db.Users.SingleAsync(u => u.Email == "owner@test.com")).Id));
        await using var context = new ApplicationDbContext(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql(connection, npgsql => npgsql.EnableRetryOnFailure(3))
            .AddInterceptors(new LostCommitReply())
            .Options);
        var service = new DocumentService(context, _fakeBlob, NullLogger<DocumentService>.Instance, Options.Create(new UploadOptions()));

        await service.DeleteDocumentAsync(id, ownerId);

        _fakeBlob.HasBlob(blob).Should().BeFalse();
        (await StorageUsedAsync()).Should().Be(before);
    }

    [Fact]
    public async Task ConfirmUpload_AfterItFailed_IsRefusedBeforeTouchingStorage()
    {
        var projectId = await GetProjectIdAsync();
        var (id, blob) = await UploadAsync(projectId, 1000, confirm: false);
        _fakeBlob.SeedBlob(blob, 5000);
        (await _client.PostAsync($"/api/documents/{id}/confirm", null)).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        _fakeBlob.SeedBlob(blob, 500); // sent again through the same link

        (await _client.PostAsync($"/api/documents/{id}/confirm", null)).StatusCode.Should().Be(HttpStatusCode.BadRequest);

        _fakeBlob.ConfirmedBlobs.Should().NotContain(blob);
    }

    [Fact]
    public async Task Cleanup_RemovesOldUnfinishedUploadsWithTheirFiles_AndNothingElse()
    {
        var projectId = await GetProjectIdAsync();
        var oldPending = await UploadAsync(projectId, 1000, confirm: false);
        var oldFailed = await UploadAsync(projectId, 1000, confirm: false);
        var oldActive = await UploadAsync(projectId, 1000);
        var newPending = await UploadAsync(projectId, 1000, confirm: false);
        var oldIds = new[] { oldPending.Id, oldFailed.Id, oldActive.Id };
        await WithDbAsync(db => db.Documents.Where(d => oldIds.Contains(d.Id))
            .ExecuteUpdateAsync(s => s.SetProperty(d => d.CreatedAt, DateTime.UtcNow.AddDays(-1))));
        await WithDbAsync(db => db.Documents.Where(d => d.Id == oldFailed.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(d => d.Status, DocumentStatus.Failed)));

        await RunCleanupAsync();

        foreach (var (doc, kept) in new[] { (oldPending, false), (oldFailed, false), (oldActive, true), (newPending, true) })
        {
            (await RowExistsAsync(doc.Id)).Should().Be(kept);
            _fakeBlob.HasBlob(doc.Blob).Should().Be(kept);
        }
    }
}
