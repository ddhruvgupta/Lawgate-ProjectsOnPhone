using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using LegalDocSystem.Infrastructure.Data;
using LegalDocSystem.IntegrationTests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace LegalDocSystem.IntegrationTests.Controllers;

[Collection("Integration")]
public class UserControllerTests : IAsyncLifetime
{
    private readonly TestWebAppFactory _factory;
    private HttpClient _client = null!;

    public UserControllerTests(TestWebAppFactory factory)
    {
        _factory = factory;
    }

    public async Task InitializeAsync()
    {
        await _factory.InitializeDatabaseAsync();
        _client = _factory.CreateClient();
        var token = await _factory.GetAuthTokenAsync(_client, "owner@test.com", "Test@1234");
        _client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
    }

    public Task DisposeAsync()
    {
        _client.Dispose();
        return Task.CompletedTask;
    }

    [Fact]
    public async Task GetUsers_Returns200WithCurrentUser()
    {
        // Act
        var response = await _client.GetAsync("/api/users");

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.OK);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        doc.RootElement.ValueKind.Should().Be(JsonValueKind.Array);
        doc.RootElement.GetArrayLength().Should().BeGreaterThanOrEqualTo(1);
    }

    [Fact]
    public async Task CreateUser_Returns201WithNewUser()
    {
        // Act
        var response = await _client.PostAsJsonAsync("/api/users", new
        {
            firstName = "New",
            lastName = "Member",
            email = $"newmember_{Guid.NewGuid()}@test.com",
            password = "Member@1234",
            role = "User"
        });

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.Created);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        doc.RootElement.GetProperty("firstName").GetString().Should().Be("New");
    }

    [Fact]
    public async Task CreateUser_WithDuplicateEmail_ReturnsBadRequest()
    {
        // Arrange: create a user first
        var email = $"duplicate_{Guid.NewGuid()}@test.com";
        var firstResponse = await _client.PostAsJsonAsync("/api/users", new
        {
            firstName = "First",
            lastName = "User",
            email = email,
            password = "Member@1234",
            role = "User"
        });
        firstResponse.StatusCode.Should().Be(HttpStatusCode.Created);

        // Act: try creating another user with the same email
        var response = await _client.PostAsJsonAsync("/api/users", new
        {
            firstName = "Duplicate",
            lastName = "User",
            email = email,
            password = "Member@1234",
            role = "User"
        });

        // Assert: the middleware returns 400 for InvalidOperationException
        response.StatusCode.Should().BeOneOf(HttpStatusCode.BadRequest, HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task ToggleUserStatus_Returns200()
    {
        // Arrange: create a user to toggle
        var createResponse = await _client.PostAsJsonAsync("/api/users", new
        {
            firstName = "Toggle",
            lastName = "Me",
            email = $"toggle_{Guid.NewGuid()}@test.com",
            password = "Toggle@1234",
            role = "User"
        });
        createResponse.StatusCode.Should().Be(HttpStatusCode.Created);

        var createJson = await createResponse.Content.ReadAsStringAsync();
        using var createDoc = JsonDocument.Parse(createJson);
        var userId = createDoc.RootElement.GetProperty("id").GetInt32();

        // Act
        var response = await _client.PostAsync($"/api/users/{userId}/toggle-status", null);

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Theory]
    [InlineData("CompanyOwner", "PlatformAdmin", HttpStatusCode.Forbidden)]
    [InlineData("CompanyOwner", "PlatformSuperAdmin", HttpStatusCode.Forbidden)]
    [InlineData("CompanyOwner", "99", HttpStatusCode.Forbidden)]
    [InlineData("CompanyOwner", "CompanyOwner", HttpStatusCode.Created)]
    [InlineData("Admin", "PlatformSuperAdmin", HttpStatusCode.Forbidden)]
    [InlineData("Admin", "CompanyOwner", HttpStatusCode.Forbidden)]
    [InlineData("Admin", "Viewer", HttpStatusCode.Created)]
    public async Task CreateUser_OnlyAssignsRolesTheCallerMayGive(string callerRole, string newRole, HttpStatusCode expected)
    {
        var (caller, _) = await SignInAsNewUserAsync(callerRole);

        var response = await caller.PostAsJsonAsync("/api/users", NewUser(newRole));

        response.StatusCode.Should().Be(expected);
    }

    [Fact]
    public async Task ToggleUserStatus_RefusesToDeactivateAnOwnerOrYourself()
    {
        var (_, ownerId) = await SignInAsNewUserAsync("CompanyOwner");
        var (admin, adminId) = await SignInAsNewUserAsync("Admin");

        foreach (var id in new[] { ownerId, adminId })
        {
            var response = await admin.PostAsync($"/api/users/{id}/toggle-status", null);
            response.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        }
    }

    [Fact]
    public async Task Viewer_CanReadButNotChangeProjectsOrDocuments()
    {
        var (viewer, _) = await SignInAsNewUserAsync("Viewer");
        var project = new { name = "By a viewer" };

        (await viewer.GetAsync("/api/projects")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await viewer.PostAsJsonAsync("/api/projects", project)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await viewer.PutAsJsonAsync("/api/projects/1", project)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await viewer.PostAsJsonAsync("/api/documents/upload-url", new { projectId = 1, fileName = "a.pdf", fileSizeBytes = 1 }))
            .StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await viewer.PostAsync("/api/documents/1/confirm", null)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }

    private static object NewUser(string role, string? email = null) => new
    {
        firstName = "Role",
        lastName = "Test",
        email = email ?? $"role_{Guid.NewGuid()}@test.com",
        password = "Member@1234",
        role
    };

    /// <summary>The owner adds a user with this role, who then signs in.</summary>
    private async Task<(HttpClient Client, int Id)> SignInAsNewUserAsync(string role)
    {
        var email = $"role_{Guid.NewGuid()}@test.com";
        (await _client.PostAsJsonAsync("/api/users", NewUser(role, email))).StatusCode.Should().Be(HttpStatusCode.Created);

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var user = await db.Users.SingleAsync(u => u.Email == email);
        user.IsEmailVerified = true;
        await db.SaveChangesAsync();

        var client = _factory.CreateClient();
        var token = await _factory.GetAuthTokenAsync(client, email, "Member@1234");
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return (client, user.Id);
    }
}
