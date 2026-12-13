package com.nguyentandung.stockflow.wms;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.util.Base64;
import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.PortBinding;
import com.github.dockerjava.api.model.Ports;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

@TestConfiguration(proxyBeanMethods = false)
class TestcontainersConfiguration {

	@Bean
	@ServiceConnection
	PostgreSQLContainer postgresContainer() {
		return new PostgreSQLContainer(DockerImageName.parse(System.getProperty("stockflow.test.postgres-image",
                "postgres:16-alpine@sha256:a0aa83bb6b608d6d3471e79745b6be0fd25f09d1ae6a2ad87bb4b0074816ffbf"))
                .asCompatibleSubstituteFor("postgres"))
                .withPassword(java.util.UUID.randomUUID().toString())
                .withEnv("POSTGRES_INITDB_ARGS", "--encoding=UTF8 --locale-provider=icu --icu-locale=und")
                .withCreateContainerCmdModifier(cmd -> cmd.getHostConfig().withPortBindings(
                        new PortBinding(Ports.Binding.bindIp("127.0.0.1"),new ExposedPort(5432))));
	}

	@Bean
	DynamicPropertyRegistrar securityTestProperties() throws Exception {
		KeyPair keys = generateKeyPair();
		Path privateKey = writePem("PRIVATE KEY", keys.getPrivate().getEncoded());
		Path publicKey = writePem("PUBLIC KEY", keys.getPublic().getEncoded());
		return registry -> {
			registry.add("stockflow.security.jwt.private-key-path", privateKey::toString);
			registry.add("stockflow.security.jwt.public-key-path", publicKey::toString);
			registry.add("stockflow.security.jwt.issuer", () -> "urn:stockflow:test");
			registry.add("stockflow.security.jwt.audience", () -> "stockflow-api-test");
			registry.add("stockflow.security.jwt.clock-skew", () -> "0s");
			registry.add("stockflow.security.bcrypt-strength", () -> "10");
			registry.add("stockflow.security.allowed-origins", () -> "http://localhost:3000");
		};
	}

	static KeyPair generateKeyPair() throws Exception {
		KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
		generator.initialize(2048);
		return generator.generateKeyPair();
	}

	private static Path writePem(String type, byte[] encoded) throws Exception {
		Path file = Files.createTempFile("stockflow-test-", ".pem");
		file.toFile().deleteOnExit();
		String body = Base64.getMimeEncoder(64, new byte[] {'\n'}).encodeToString(encoded);
		Files.writeString(file, "-----BEGIN " + type + "-----\n" + body + "\n-----END " + type + "-----\n");
		return file;
	}

}
