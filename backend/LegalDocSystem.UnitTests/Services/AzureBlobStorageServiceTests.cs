using System.Web;
using FluentAssertions;
using LegalDocSystem.Domain.Enums;
using LegalDocSystem.Infrastructure.Services;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace LegalDocSystem.UnitTests.Services;

public class AzureBlobStorageServiceTests
{
    // Signing is local, so a dummy key is enough and nothing connects to storage.
    private readonly AzureBlobStorageService _sut = new(new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:BlobStorage"] =
                "DefaultEndpointsProtocol=https;AccountName=test;AccountKey=dGVzdA==;EndpointSuffix=core.windows.net"
        })
        .Build());

    [Fact]
    public void GetSasUri_WithDownloadFileName_TellsBrowserToSaveTheFile()
    {
        var uri = _sut.GetSasUri("1/x.pdf", "company-1", StorageAccessPermissions.Read, 10, "R\u00e9sum\u00e9 \"v1\".pdf");

        HttpUtility.ParseQueryString(new Uri(uri).Query)["rscd"].Should().Be("attachment; filename*=utf-8''R%C3%A9sum%C3%A9%20%22v1%22.pdf");
    }

    [Fact]
    public void GetSasUri_WithoutDownloadFileName_LeavesDispositionUnset()
    {
        _sut.GetSasUri("1/x.pdf", "company-1", StorageAccessPermissions.Read, 10).Should().NotContain("rscd=");
    }
}
