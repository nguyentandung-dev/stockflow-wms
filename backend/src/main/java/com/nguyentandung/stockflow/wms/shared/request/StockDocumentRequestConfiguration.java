package com.nguyentandung.stockflow.wms.shared.request;

import com.nguyentandung.stockflow.wms.adjustment.application.StockAdjustmentModels;
import com.nguyentandung.stockflow.wms.stocktaking.application.StocktakingModels;
import com.nguyentandung.stockflow.wms.transfer.application.StockTransferModels;
import java.math.BigDecimal;
import java.util.List;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.converter.json.JacksonJsonHttpMessageConverter;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.cfg.CoercionAction;
import tools.jackson.databind.cfg.CoercionInputShape;
import tools.jackson.databind.cfg.EnumFeature;

@Configuration(proxyBeanMethods = false)
class StockDocumentRequestConfiguration implements WebMvcConfigurer {
    private static final List<Class<?>> REQUESTS = List.of(
            StockTransferModels.Create.class, StockTransferModels.Patch.class,
            StockTransferModels.Transition.class, StockTransferModels.Cancel.class,
            StockAdjustmentModels.Create.class, StockAdjustmentModels.Patch.class,
            StockAdjustmentModels.Transition.class, StockAdjustmentModels.Cancel.class);

    @Override
    public void extendMessageConverters(List<HttpMessageConverter<?>> converters) {
        for (var converter : converters) {
            if (converter instanceof JacksonJsonHttpMessageConverter json) {
                var strict = json.getMapper().rebuild()
                        .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                        .enable(EnumFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
                        .withCoercionConfig(BigDecimal.class, config -> config
                                .setCoercion(CoercionInputShape.String, CoercionAction.Fail)
                                .setCoercion(CoercionInputShape.EmptyString, CoercionAction.Fail))
                        .build();
                var countRequests = strict.rebuild()
                        .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                        .build();
                for (var type : List.of(StocktakingModels.Create.class, StocktakingModels.Extend.class,
                        StocktakingModels.Open.class, StocktakingModels.Observe.class,
                        StocktakingModels.Reason.class, StocktakingModels.Correction.class,
                        com.nguyentandung.stockflow.wms.auth.application.ProfileModels.Update.class,
                        com.nguyentandung.stockflow.wms.auth.application.ProfileModels.Reset.class)) {
                    json.registerMappersForType(type, mappers ->
                            json.getSupportedMediaTypes().forEach(media -> mappers.put(media, countRequests)));
                }
                for (var type : REQUESTS) {
                    json.registerMappersForType(type, mappers ->
                            json.getSupportedMediaTypes().forEach(media -> mappers.put(media, strict)));
                }
            }
        }
    }
}
