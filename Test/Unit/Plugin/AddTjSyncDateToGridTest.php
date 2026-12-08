<?php

declare(strict_types=1);

namespace Taxjar\SalesTax\Test\Unit\Plugin;

use Magento\Framework\DB\Adapter\Pdo\Mysql;
use Magento\Framework\DB\Select;
use Magento\Framework\DB\Select\SelectRenderer;
use Magento\Framework\View\Element\UiComponent\DataProvider\CollectionFactory;
use Magento\Sales\Model\ResourceModel\Order\Creditmemo\Grid\Collection as CreditmemoGridCollection;
use Magento\Sales\Model\ResourceModel\Order\Creditmemo\Order\Grid\Collection as OrderCreditmemoGridCollection;
use Magento\Sales\Model\ResourceModel\Order\Grid\Collection as OrderGridCollection;
use PHPUnit\Framework\Attributes\AllowMockObjectsWithoutExpectations;
use PHPUnit\Framework\Attributes\DataProvider;
use ReflectionProperty;
use Taxjar\SalesTax\Plugin\AddTjSyncDateToGrid;
use Taxjar\SalesTax\Test\Unit\UnitTestCase;

#[AllowMockObjectsWithoutExpectations]
class AddTjSyncDateToGridTest extends UnitTestCase
{
    /**
     * @dataProvider gridFilters
     */
    // phpcs:ignore Squiz.PHP.CommentedOutCode.Found
    #[DataProvider('gridFilters')]
    public function testJoinedGridFilters($collectionClass, $field, $condition, $expectedWhere): void
    {
        $connection = $this->getMockBuilder(Mysql::class)
            ->disableOriginalConstructor()
            ->onlyMethods(['_connect', '_quote', 'getTableName'])
            ->getMock();
        $connection->method('_quote')->willReturnCallback(static function ($value) {
            return "'" . $value . "'";
        });
        $connection->method('getTableName')->willReturnArgument(0);
        $select = new Select($connection, new SelectRenderer([]));
        $select->from(['main_table' => 'sales_creditmemo_grid']);
        $collection = $this->getMockBuilder($collectionClass)
            ->disableOriginalConstructor()
            ->onlyMethods(['getConnection'])
            ->getMock();
        $collection->method('getConnection')->willReturn($connection);
        (new ReflectionProperty($collectionClass, '_select'))->setValue($collection, $select);
        $collection->addFilterToMap('created_at', 'main_table.created_at');
        if ($collectionClass === OrderGridCollection::class) {
            $collection->addFilterToMap('entity_id', 'main_table.entity_id');
        }

        $plugin = new AddTjSyncDateToGrid();
        $result = $plugin->afterGetReport($this->createStub(CollectionFactory::class), $collection);
        $result->addFieldToFilter($field, $condition);

        self::assertSame($collection, $result);
        self::assertArrayHasKey('sales_alias', $select->getPart(Select::FROM));
        self::assertSame([$expectedWhere], $select->getPart(Select::WHERE));
    }

    public static function gridFilters(): array
    {
        $cases = [];
        $grids = [OrderGridCollection::class, CreditmemoGridCollection::class, OrderCreditmemoGridCollection::class];
        foreach ($grids as $grid) {
            $cases[$grid . ' selected'] = [
                $grid, 'entity_id', ['in' => [1, 2]], "(`main_table`.`entity_id` IN('1', '2'))"
            ];
            $cases[$grid . ' excluded'] = [
                $grid, 'entity_id', ['nin' => [1, 2]], "(`main_table`.`entity_id` NOT IN('1', '2'))"
            ];
            $cases[$grid . ' date'] = [
                $grid,
                'created_at',
                ['gteq' => '2026-01-01 00:00:00'],
                "(`main_table`.`created_at` >= '2026-01-01 00:00:00')"
            ];
        }
        return $cases;
    }
}
